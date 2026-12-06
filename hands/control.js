// Gesture controls for the original drag controller and quartet mixer.
window.OperaHands = (() => {
  const unit = (n) => Math.max(0, Math.min(1, n));
  const pitchSpan = 0.68 * 0.7; // Use 70% of the original left-hand travel.
  class Performance {
    constructor(opera, canPerform) {
      this.canPerform = canPerform;
      this.opera = opera;
      this.live = 1;
      this.applied = 1;
      this.appliedSoprano = 1;
      this.resetPlayback();
    }
    release() {
      if (this.drag && this.opera.blobController === this.drag)
        this.opera.blobController = null;
      this.drag = null;
    }
    move(x, y) {
      const op = this.opera,
        blob = op.blobs[0].blob;
      if (this.drag && this.drag.blob !== blob) this.release();
      if (op.blobController && op.blobController !== this.drag) return;
      if (!this.drag) {
        this.drag = { blob, step() {} };
        op.tutorialState.hasInteracted = true;
        op.onBlobInteraction?.(0);
      }
      const height = unit(0.5 + (0.52 - y) / pitchSpan);
      const horizontal = unit((x - 0.1) / 0.66);
      this.drag.pitchHeight = height;
      this.drag.yScale =
        (blob.MIN_Y + (blob.MAX_Y - blob.MIN_Y) * height) /
        (blob.restMouthCentroid[1] * blob.config.stretch);
      this.drag.zOffset = (horizontal * 0.5 - 0.15) * blob.config.stretch;
      op.blobController = this.drag;
    }
    setLive(value) {
      const level = Math.round(unit(value) * 100);
      if (this.live === level / 100) return;
      this.live = level / 100;
      const op = this.opera;
      if (op.isRecording) {
        const events = (op.currentRecording.masterGain ||= []);
        events.push({
          ms: Math.round(op.clock.getTimeMs() - op.recordingStartTime),
          level,
        });
      }
    }
    resetPlayback() {
      this.playback = {
        masterGain: { cursor: 0, gain: 1 },
        sopranoGain: { cursor: 0, gain: 1 },
      };
    }
    gainAt(track, time) {
      const events = this.opera.playingRecording?.[track];
      const state = this.playback[track];
      while (
        events &&
        state.cursor < events.length &&
        events[state.cursor].ms <= time
      )
        state.gain = unit(events[state.cursor++].level / 100);
      return state.gain;
    }
    update() {
      const op = this.opera;
      let gain = this.live;
      let soprano = 1;
      if (!this.canPerform()) {
        this.release();
        const time = op.clock.getTimeMs() - op.playbackStartTime;
        gain = op.playing ? this.gainAt("masterGain", time) : 1;
        if (op.playing) soprano = this.gainAt("sopranoGain", time);
      }
      if (gain !== this.applied) {
        this.applied = gain;
        op.audio.masterGain.gain.setTargetAtTime(
          gain,
          op.audio.audioContext.currentTime,
          0.01,
        );
      }
      if (soprano === this.appliedSoprano) return;
      this.appliedSoprano = soprano;
      const runner = op.audio.synthRunner;
      if (runner.synth) runner.synth.sopranoGain = soprano;
      else
        runner.workletNode.port.postMessage({
          type: "SopranoGain",
          value: soprano,
        });
    }
  }

  function attach(op, ui, canPerform) {
    const music = (op.handPerformance = new Performance(op, canPerform));
    const panel = document.createElement("aside");
    panel.id = "hands-panel";
    panel.innerHTML = `
      <button type="button" aria-pressed="false">开启手势</button>
      <output aria-live="polite"></output>`;
    document.body.append(panel);
    const button = panel.querySelector("button"),
      status = panel.querySelector("output");
    button.title =
      "左手上下调音高、左右换元音；右手握拳调四个声部的总音量。双手各伸食指开始录制，右手拇指和食指捏成圈做 OK，保持片刻结束录制。";
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let current = null;
    function say(text) {
      if (status.textContent !== text) status.textContent = text;
    }
    function stop(message = "") {
      const session = current;
      current = null;
      if (session) {
        clearTimeout(session.timer);
        clearTimeout(session.timeout);
        session.stream?.getTracks().forEach((track) => track.stop());
        session.worker?.terminate();
      }
      video.pause();
      video.srcObject = null;
      music.release();
      music.setLive(1);
      button.textContent = "开启手势";
      button.setAttribute("aria-pressed", "false");
      say(message);
    }
    function consume({ hands, rightOk }, session) {
      if (
        !canPerform() ||
        ui.showingInfo ||
        ui.showingLocationSelector ||
        ui.showingLocationPlaylist ||
        ui.showingFestivePlaylist ||
        ui.locationState.kind !== "Loaded"
      ) {
        music.release();
        session.volumeGrip = null;
        session.command = null;
        say("返回演唱舞台后可用手势");
        return;
      }
      const now = performance.now();
      const left = hands.Left,
        right = hands.Right;
      let command = null;
      if (left?.pointing && right?.pointing) command = "start";
      else if (rightOk && (op.isRecording || session.command === "stop"))
        command = "stop";
      // Bridge a brief tracking gap only for the hands needed by the active command.
      if (
        !command &&
        session.command &&
        (!right || (session.command === "start" && !left)) &&
        now - session.commandSeen < 160
      )
        return;
      if (command) session.commandSeen = now;
      if (command !== session.command) {
        session.command = command;
        session.commandSince = now;
        session.commandFired = false;
      }
      if (
        command &&
        !session.commandFired &&
        now - session.commandSince >= 300
      ) {
        session.commandFired = true;
        if (command === "start" && !op.isRecording)
          document.getElementById("record").click();
        if (command === "stop" && op.isRecording) ui.endRecording();
      }
      // Left-hand singing continues while the right-hand stop gesture is being confirmed.
      if (command === "start" || (command === "stop" && session.commandFired)) {
        music.release();
        session.left = null;
        session.volumeGrip = null;
        say(
          command === "stop"
            ? "录制已结束"
            : op.isRecording
              ? "正在录制 · 松开手势即可演唱"
              : "保持双食指，开始录制",
        );
        return;
      }
      // A missed detection during a move must not become a new grip anchor.
      // Opening the hand releases immediately, leaving the camera releases after a short gap.
      if (!right && session.volumeGrip) session.volumeGrip.missingSince ??= now;
      if (
        session.volumeGrip?.missingSince != null &&
        now - session.volumeGrip.missingSince >= 300
      )
        session.volumeGrip = null;
      if (right?.fist) {
        session.volumeGrip ??= { y: right.y, gain: music.live };
        session.volumeGrip.missingSince = null;
        const gain =
          session.volumeGrip.gain + (session.volumeGrip.y - right.y) / 0.68;
        music.setLive(gain);
        if (gain < 0 || gain > 1)
          session.volumeGrip = { y: right.y, gain: music.live };
      } else if (right) session.volumeGrip = null;
      if (left) {
        if (!op.completedTutorial()) op.skipTutorial();
        const filter = session.left;
        const blend = 1 - Math.exp(-(now - session.seen) / 75);
        session.left = filter
          ? {
              x: filter.x + (left.x - filter.x) * blend,
              y: filter.y + (left.y - filter.y) * blend,
            }
          : left;
        session.seen = now;
        music.move(session.left.x, session.left.y);
      } else if (now - session.seen > 220) {
        music.release();
        session.left = null;
      }
      say(
        command === "stop"
          ? "保持右手 OK，结束录制"
          : (op.isRecording ? "录制中 · " : "") +
              (left ? "左手演唱" : "请举起左手") +
              " · " +
              (right?.fist ? "右手握拳 · 总音量 " : "总音量保持 ") +
              Math.round(music.live * 100) +
              "%",
      );
    }
    async function start() {
      const session = (current = { seen: 0 });
      button.textContent = "关闭手势";
      button.setAttribute("aria-pressed", "true");
      say("请允许摄像头权限");
      try {
        op.audio.tryUnlock();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 20 },
          },
        });
        if (current !== session) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        session.stream = stream;
        stream.getVideoTracks()[0].onended = () => {
          if (current === session) stop("摄像头已断开，可重新开启");
        };
        video.srcObject = stream;
        await video.play();
        if (current !== session) return;
        say("正在载入本地手部模型");
        const worker = (session.worker = new Worker(
          "/blob-opera/hands/tracker.js?v=ok1",
        ));
        const fail = () => {
          if (current === session)
            stop("手部识别未能运行，请重试或使用最新版 Chrome");
        };
        worker.onerror = fail;
        async function send() {
          if (current !== session) return;
          try {
            const bitmap = await createImageBitmap(video);
            if (current !== session) {
              bitmap.close();
              return;
            }
            worker.postMessage(
              {
                frame: bitmap,
                timestamp: performance.now(),
                recording: op.isRecording,
              },
              [bitmap],
            );
            session.timeout = setTimeout(fail, 12000);
          } catch {
            fail();
          }
        }
        worker.onmessage = ({ data }) => {
          if (current !== session) return;
          clearTimeout(session.timeout);
          if (data.error) {
            console.warn(data.error);
            fail();
            return;
          }
          if (data.ready) {
            if (canPerform() && !op.completedTutorial()) op.skipTutorial();
          } else consume(data, session);
          session.timer = setTimeout(send, 40);
        };
        worker.postMessage({ init: true });
        session.timeout = setTimeout(fail, 45000);
      } catch (error) {
        if (current === session)
          stop(
            error.name === "NotAllowedError"
              ? "未获摄像头权限，可在浏览器中允许后重试"
              : "无法打开摄像头，请检查设备后重试",
          );
      }
    }
    button.onclick = () => (current ? stop() : start());
    window.addEventListener("pagehide", () => stop());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && current) stop();
    });
    return music;
  }
  return { attach };
})();
