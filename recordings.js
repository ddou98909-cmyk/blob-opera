// Adapter for the standalone player. Scores use the original RecordingMessage format.
(() => {
  const bundled = new Set(["ArHydYNos2", "LochLomond2", "Shosholoza2", "arirang2", "auldlangsyne", "awayinamanger", "countryclub1", "diosnuncamuere2", "doraji1", "downtotheriver1", "dvorak1", "frerejacques4", "gymnopedie6", "habanera2", "hallelujahchorus5", "hanriver1", "harktheheraldangelssing", "jinglebells", "joytotheworld", "labamba2", "lallorona2", "londonderryair1", "nkosi2", "ocomeallyefaithful", "onceinroyaldavidscity", "silentnight", "summertime3", "thefirstnoel", "thulababa2", "wellerman3", "whenthesaints4"]);
  const prefix = "score-";
  const googleStorage = "https://storage.googleapis.com/cilex-aeiopera.appspot.com/recordings/";

  window.standaloneRecordings = {
    async load(id) {
      if (id.startsWith(prefix)) {
        const encoded = id.slice(prefix.length).replace(/-/g, "+").replace(/_/g, "/");
        const bytes = atob(encoded);
        return Uint8Array.from(bytes, char => char.charCodeAt(0));
      }
      if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid recording ID");
      const url = bundled.has(id)
        ? "/blob-opera/recordings/" + id + ".bin"
        : googleStorage + encodeURIComponent(id);
      const response = await fetch(url);
      if (!response.ok) throw new Error("Recording unavailable: " + response.status);
      return new Uint8Array(await response.arrayBuffer());
    },
    async save(bytes) {
      // Store the score in the fragment so a new browser can replay it without a database.
      const chunks = [];
      for (let start = 0; start < bytes.length; start += 8192) {
        chunks.push(String.fromCharCode(...bytes.subarray(start, start + 8192)));
      }
      const encoded = btoa(chunks.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      return {id: prefix + encoded};
    }
  };
})();
