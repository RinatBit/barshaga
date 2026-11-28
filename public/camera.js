import { setMessage, translate } from "./i18n.js";

export function bindCamera(button, onCapture) {
  const picker = document.querySelector("#doc-camera-file");
  const dialog = document.querySelector("#camera-dialog");
  const video = document.querySelector("#camera-preview");
  const take = document.querySelector("#camera-take");
  const close = document.querySelector("#camera-close");
  const fallback = document.querySelector("#camera-fallback");
  const status = document.querySelector("#camera-status");
  let revision = 0;
  let stream;

  function stopTracks() {
    revision++;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.srcObject = null;
  }

  function closeCamera() {
    stopTracks();
    if (dialog.open) dialog.close();
  }

  function showFailure(message) {
    stopTracks();
    video.hidden = true;
    take.hidden = true;
    fallback.hidden = false;
    setMessage(status, message);
  }

  async function openCamera() {
    const handheld = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const openNative = handheld || !navigator.mediaDevices?.getUserMedia || !dialog.showModal;
    if (openNative) {
      picker.click();
      return;
    }
    if (dialog.open) return;
    setMessage(status, "cameraOpening");
    video.hidden = true;
    take.hidden = false;
    take.disabled = true;
    fallback.hidden = true;
    dialog.showModal();
    const attempt = ++revision;

    try {
      const candidate = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }
      });
      if (attempt !== revision || !dialog.open) {
        candidate.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = candidate;
      video.srcObject = stream;
      await video.play();
      if (attempt !== revision || !dialog.open) return;
      video.hidden = false;
      take.disabled = false;
      setMessage(status, "cameraFrame");
    } catch (error) {
      if (attempt !== revision || !dialog.open) return;
      showFailure(error.name === "NotAllowedError" ? "cameraDenied" : "cameraUnavailable");
    }
  }

  button.addEventListener("click", () => {
    if (button.getAttribute("aria-disabled") !== "true") openCamera();
  });
  picker.addEventListener("change", () => {
    const photo = picker.files[0];
    picker.value = "";
    if (photo) onCapture(photo, button);
  });
  close.addEventListener("click", closeCamera);
  dialog.addEventListener("close", () => {
    if (!dialog.open) stopTracks();
  });
  fallback.addEventListener("click", () => {
    closeCamera();
    picker.click();
  });
  window.addEventListener("pagehide", closeCamera);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open) closeCamera();
  });

  take.addEventListener("click", () => {
    if (!video.videoWidth || !video.videoHeight) {
      setMessage(status, "cameraFrameError");
      return;
    }
    take.disabled = true;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0);
    const attempt = revision;
    canvas.toBlob((blob) => {
      if (attempt !== revision || !dialog.open) return;
      if (!blob) {
        take.disabled = false;
        setMessage(status, "cameraFrameError");
        return;
      }
      closeCamera();
      onCapture(new File([blob], translate("cameraFile"), { type: "image/jpeg" }), button);
    }, "image/jpeg", .94);
  });
}
