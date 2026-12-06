// A classic worker lets the MediaPipe WASM loader use importScripts.
let detector;
const distance3D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const imageDistance = (a, b, aspect) =>
  Math.hypot((a.x - b.x) * aspect, a.y - b.y);

function fingerShape(points, image, base, palmSize, aspect) {
  // Hidden fingertips on a back-facing fist have unreliable depth estimates.
  // Look for the tip folding back past the middle joint toward the wrist.
  const tipImage = image[base + 3];
  if (
    imageDistance(image[base], tipImage, aspect) < 0.5 * palmSize &&
    imageDistance(image[0], tipImage, aspect) + 0.1 * palmSize <
      imageDistance(image[0], image[base + 1], aspect)
  )
    return "curled";
  const [knuckle, middle, distal, tip] = points.slice(base, base + 4);
  const length =
    distance3D(knuckle, middle) +
    distance3D(middle, distal) +
    distance3D(distal, tip);
  const reach = distance3D(knuckle, tip) / Math.max(length, 1e-6);
  const beyondMiddle =
    distance3D(points[0], tip) > distance3D(points[0], middle);
  if (reach >= 0.88 && beyondMiddle) return "straight";
  if (reach < 0.78 || !beyondMiddle) return "curled";
  return "bent";
}

function readHands(result, aspect) {
  const hands = {};
  for (let i = 0; i < result.landmarks.length; i++) {
    const { categoryName, score } = result.handedness[i][0];
    if (score < 0.55) continue;
    if ((hands[categoryName]?.score ?? 0) > score) continue;
    const points = result.landmarks[i];
    const world = result.worldLandmarks[i];
    const palm = [0, 5, 9, 13, 17].map((j) => points[j]);
    const palmSize = Math.max(
      imageDistance(points[5], points[17], aspect),
      imageDistance(points[0], points[9], aspect),
    );
    const fingers = [5, 9, 13, 17].map((j) =>
      fingerShape(world, points, j, palmSize, aspect),
    );
    const curled = fingers.filter((shape) => shape === "curled").length;
    const x = palm.reduce((sum, p) => sum + p.x, 0) / palm.length;
    const y = palm.reduce((sum, p) => sum + p.y, 0) / palm.length;
    hands[categoryName] = {
      score,
      x: 1 - x,
      y,
      // Pinch distance scales with the hand. The extended fingers distinguish OK from a fist.
      ok:
        imageDistance(points[4], points[8], aspect) <= 0.34 * palmSize &&
        distance3D(world[4], world[8]) <=
          0.55 * distance3D(world[0], world[9]) &&
        fingers.slice(1).filter((shape) => shape === "straight").length >= 2,
      pointing:
        fingers[0] === "straight" &&
        fingers.slice(1).every((f) => f !== "straight") &&
        curled >= 2,
      fist:
        curled >= 3 && fingers[0] === "curled" && !fingers.includes("straight"),
    };
  }
  return hands;
}

let maskCanvas;
let nextRetry = 0;
function maskLeftHand(frame, points) {
  if (
    !maskCanvas ||
    maskCanvas.width !== frame.width ||
    maskCanvas.height !== frame.height
  )
    maskCanvas = new OffscreenCanvas(frame.width, frame.height);
  const ctx = maskCanvas.getContext("2d");
  ctx.drawImage(frame, 0, 0);
  const xs = points.map((p) => p.x * frame.width);
  const ys = points.map((p) => p.y * frame.height);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  const w = Math.max(...xs) - x,
    h = Math.max(...ys) - y;
  const margin = Math.max(w, h) * 0.25;
  ctx.fillStyle = "gray";
  ctx.fillRect(x - margin, y - margin, w + 2 * margin, h + 2 * margin);
  return maskCanvas;
}

onmessage = async ({ data }) => {
  const frame = data.frame;
  try {
    if (!frame) {
      const { FilesetResolver, HandLandmarker } =
        await import("./vision_bundle.mjs");
      detector = await HandLandmarker.createFromOptions(
        await FilesetResolver.forVisionTasks(
          new URL("./wasm", location.href).href,
        ),
        {
          baseOptions: {
            modelAssetPath: new URL("./hand_landmarker.task", location.href)
              .href,
          },
          runningMode: "VIDEO",
          numHands: 2,
        },
      );
      postMessage({ ready: true });
      return;
    }
    const result = detector.detectForVideo(frame, data.timestamp);
    const aspect = frame.width / frame.height;
    const hands = readHands(result, aspect);
    // When the clearer left hand dominates the detector, look once more for the stop gesture.
    let rightOk = !!hands.Right?.ok;
    if (
      data.recording &&
      !hands.Right &&
      hands.Left &&
      data.timestamp >= nextRetry
    ) {
      const leftIndex = result.handedness.findIndex(
        ([h]) => h.categoryName === "Left" && h.score === hands.Left.score,
      );
      const isolated = maskLeftHand(frame, result.landmarks[leftIndex]);
      const second = detector.detectForVideo(isolated, data.timestamp + 1);
      rightOk = !!readHands(second, aspect).Right?.ok;
      nextRetry = data.timestamp + (rightOk ? 0 : 180);
    }
    postMessage({ hands, rightOk });
  } catch (error) {
    postMessage({ error: String(error.message || error) });
  } finally {
    frame?.close();
  }
};
