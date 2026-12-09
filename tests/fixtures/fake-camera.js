/* fake-camera.js — a camera for the capture screen's tests: getUserMedia
 * answered with a canvas stream of a synthetic scene, so the real capture
 * path — the outline loop, the sharpest-frame pick, the encode — runs on a
 * page whose corners are known.
 *
 * FakeCamera.install({ scene, formats }) — `scene` names a
 * SyntheticScenes spec, or is a spec itself; `formats` the frame sizes the
 * "device" offers,
 * [width, height] in the orientation the page receives them. The format
 * nearest the request's ideal aspect ratio, then its ideal size, is the one
 * delivered — and applyConstraints picks again, as a phone would. A frame is
 * repainted every 33 ms with a pixel of jitter, so frames keep arriving and
 * no two are identical. The scene is cropped to each format, never stretched.
 * `cameras` — [{ label, deviceId, look }] — is the phone's list of cameras, as
 * enumerateDevices gives it; the first is the one a request with no
 * `deviceId` is answered by, as a fused iOS camera answers, and a request
 * naming a `deviceId` gets that camera or fails. Without it the phone has
 * one camera and no names. The state returned records every request and
 * reconfiguration, which camera is running (`activeDeviceId`), and
 * `truthInFrame()` gives the page's true corners in the frames being sent;
 * setting `blank` makes the frames black, as a camera between lenses sends.
 * `capabilities` is what each track's getCapabilities reports — nothing, like
 * iOS Safari mostly, unless given, e.g. { exposureMode: ["continuous", "manual"] }.
 * A camera's `look` — { tint: [r, g, b] multipliers, lift: shades } — is how
 * its lens renders the scene: tinted, as a lens with a white balance of its
 * own does, and with its blacks lifted off zero, as glare and a flat tone
 * curve do. Applied once to a copy of the scene, so frames stay cheap.
 *
 * Needs SyntheticScenes. Exposes window.FakeCamera.
 */
(function () {
  "use strict";

  const FRAME_INTERVAL_MS = 33;
  const JITTER_PX = 1;

  function ideal(value) {
    if (value === undefined || value === null) return undefined;
    return typeof value === "object" ? value.ideal ?? value.exact ?? value.max : value;
  }

  /** The offered format a phone settles on for `video` constraints: the
   *  closest aspect first (long side over short, whichever way up), and of
   *  those the closest long side — so a phone whose 4:3 formats are all small
   *  still hands over a small 4:3 frame, which is the case the app has to
   *  catch. */
  function chooseFormat(formats, video) {
    const wantWidth = ideal(video && video.width), wantHeight = ideal(video && video.height);
    const wantAspect = ideal(video && video.aspectRatio) ||
      (wantWidth && wantHeight ? Math.max(wantWidth, wantHeight) / Math.min(wantWidth, wantHeight) : 1);
    const wantLong = Math.max(wantWidth || 0, wantHeight || 0);
    const aspectCost = ([w, h]) => Math.round(Math.abs(Math.max(w, h) / Math.min(w, h) - wantAspect) * 100);
    const sizeCost = (format) => Math.abs(Math.max(...format) - wantLong);
    return formats.slice().sort((a, b) => aspectCost(a) - aspectCost(b) || sizeCost(a) - sizeCost(b))[0];
  }

  /** A copy of `source` as a lens with `look` would render it. */
  function lookedAt(source, { tint = [1, 1, 1], lift = 0 }) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width; canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        data[i + channel] = lift + data[i + channel] * tint[channel] * (255 - lift) / 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  function install({ scene, formats, cameras = null, capabilities = {} }) {
    const spec = typeof scene === "object" ? { seed: 1, ...scene } : SyntheticScenes.SCENES.find((candidate) => candidate.name === scene);
    if (!spec) throw new Error(`No synthetic scene named ${scene}`);
    const rendered = SyntheticScenes.render(spec);
    const state = { requests: [], applied: [], activeDeviceId: null, blank: false };
    const looks = new Map(); // deviceId → the scene as that camera renders it

    if (cameras) {
      navigator.mediaDevices.enumerateDevices = async () =>
        cameras.map(({ label, deviceId }) => ({ kind: "videoinput", label, deviceId }));
    }

    navigator.mediaDevices.getUserMedia = async (constraints) => {
      state.requests.push(constraints);
      const wanted = constraints.video && constraints.video.deviceId && constraints.video.deviceId.exact;
      const camera = cameras ? (wanted ? cameras.find((candidate) => candidate.deviceId === wanted) : cameras[0]) : null;
      if (wanted && !camera) {
        const error = new Error("No such camera");
        error.name = "OverconstrainedError";
        throw error;
      }
      state.activeDeviceId = camera ? camera.deviceId : null;
      if (camera && camera.look && !looks.has(camera.deviceId)) looks.set(camera.deviceId, lookedAt(rendered.canvas, camera.look));
      const source = (camera && looks.get(camera.deviceId)) || rendered.canvas;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      const resize = ([width, height]) => { canvas.width = width; canvas.height = height; };
      resize(chooseFormat(formats, constraints.video));
      let tick = 0;
      // Cropped to the format rather than stretched, as a sensor crops to
      // its video modes: the scene's own proportions survive every format.
      const paint = () => {
        if (state.blank) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, canvas.width, canvas.height); return; }
        const scale = Math.max(canvas.width / source.width, canvas.height / source.height);
        const dx = (canvas.width - source.width * scale) / 2 + (tick % 3 - 1) * JITTER_PX;
        const dy = (canvas.height - source.height * scale) / 2;
        tick++;
        ctx.drawImage(source, dx, dy, source.width * scale, source.height * scale);
      };
      paint();
      const timer = setInterval(paint, FRAME_INTERVAL_MS);
      // Where the page's true corners are in the frames being sent.
      state.truthInFrame = () => {
        const scale = Math.max(canvas.width / source.width, canvas.height / source.height);
        const dx = (canvas.width - source.width * scale) / 2, dy = (canvas.height - source.height * scale) / 2;
        return ImageUtils.mapCorners(rendered.truth, (p) => ({ x: p.x * scale + dx, y: p.y * scale + dy }));
      };
      const stream = canvas.captureStream(30);
      const track = stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); stop(); };
      track.getSettings = () => ({ width: canvas.width, height: canvas.height, frameRate: 30, deviceId: camera ? camera.deviceId : undefined });
      track.getCapabilities = () => capabilities;
      track.applyConstraints = async (next) => {
        state.applied.push(next);
        if (next && (next.width || next.height || next.aspectRatio)) { resize(chooseFormat(formats, next)); paint(); }
      };
      return stream;
    };
    return state;
  }

  window.FakeCamera = { install };
})();
