// Browser attachment relay for ViewCoder.
// Captures user-selected images without altering the chat or agent state, then
// stores them in the local bridge so Roblox Studio receives an ordinary HTTP URL.
(() => {
  "use strict";
  if (globalThis.ViewCoderImageRelay) return;

  const MAX_IMAGE_BYTES = 15_000_000;
  const MAX_SOURCE_IMAGE_BYTES = 32_000_000;
  const OPTIMIZE_ABOVE_BYTES = 5_000_000;
  const MAX_IMAGE_EDGE = 2_048;
  const MAX_IMAGE_PIXELS = 4_200_000;
  const MAX_RECORDS = 8;
  const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000;
  const records = [];
  const recentSignatures = new Map();

  function background(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({
              ok: false,
              error: chrome.runtime.lastError.message,
            });
          } else {
            resolve(response || { ok: false, error: "No bridge response." });
          }
        });
      } catch (error) {
        resolve({ ok: false, error: String(error?.message || error) });
      }
    });
  }

  function supportedImage(file) {
    return (
      file instanceof File &&
      /^(?:image\/(?:png|jpeg|gif|webp))$/i.test(file.type || "") &&
      file.size > 0 &&
      file.size <= MAX_SOURCE_IMAGE_BYTES &&
      !/^viewcoder[_-]/i.test(file.name || "")
    );
  }

  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Image read failed."));
      reader.onabort = () => reject(new Error("Image read was cancelled."));
      reader.readAsDataURL(file);
    });
  }

  function canvasBlob(canvas, mimeType, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
  }

  function renamedImageFile(blob, original, mimeType) {
    const extension = {
      "image/png": ".png",
      "image/jpeg": ".jpg",
      "image/webp": ".webp",
    }[mimeType] || "";
    const stem = String(original.name || "viewcoder-image")
      .replace(/\.(?:png|jpe?g|gif|webp)$/i, "") || "viewcoder-image";
    return new File([blob], `${stem}${extension}`, {
      type: mimeType,
      lastModified: original.lastModified || Date.now(),
    });
  }

  async function prepareImage(record) {
    if (record.relayFile) return record.relayFile;
    const original = record.file;
    if (original.type === "image/gif") {
      if (original.size > MAX_IMAGE_BYTES) {
        throw new Error("Animated GIF attachments must be smaller than 15 MB.");
      }
      record.relayFile = original;
      return original;
    }
    if (typeof createImageBitmap !== "function") {
      if (original.size > MAX_IMAGE_BYTES) {
        throw new Error("This image is too large to optimize in the current browser tab.");
      }
      record.relayFile = original;
      return original;
    }

    let bitmap;
    try {
      bitmap = await createImageBitmap(original);
      const width = Math.max(1, Number(bitmap.width) || 1);
      const height = Math.max(1, Number(bitmap.height) || 1);
      record.width = width;
      record.height = height;
      const scale = Math.min(
        1,
        MAX_IMAGE_EDGE / Math.max(width, height),
        Math.sqrt(MAX_IMAGE_PIXELS / (width * height)),
      );
      const shouldOptimize = scale < 0.999 || original.size > OPTIMIZE_ABOVE_BYTES;
      if (!shouldOptimize) {
        record.relayFile = original;
        return original;
      }

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d", { alpha: true });
      if (!context) throw new Error("Image optimization is unavailable.");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      let outputType = original.type === "image/jpeg"
        ? "image/jpeg"
        : original.type === "image/webp"
          ? "image/webp"
          : "image/png";
      let blob = await canvasBlob(
        canvas,
        outputType,
        outputType === "image/png" ? undefined : 0.88,
      );
      // Very detailed transparent PNGs can remain over the relay limit after a
      // resize. WebP keeps transparency while making the Studio upload bounded.
      if (blob && blob.size > MAX_IMAGE_BYTES && original.type === "image/png") {
        const webp = await canvasBlob(canvas, "image/webp", 0.9);
        if (webp?.size && webp.size < blob.size) {
          blob = webp;
          outputType = "image/webp";
        }
      }
      if (!blob?.size) throw new Error("The browser could not optimize this image.");
      const candidate = renamedImageFile(blob, original, outputType);
      if (candidate.size > MAX_IMAGE_BYTES) {
        throw new Error("The optimized image is still larger than 15 MB.");
      }
      // A dimension resize is always useful. A same-size image is only replaced
      // when compression materially helps or the source cannot fit the relay.
      if (scale < 0.999 || original.size > MAX_IMAGE_BYTES || candidate.size < original.size * 0.97) {
        record.optimized = true;
        record.optimizedWidth = canvas.width;
        record.optimizedHeight = canvas.height;
        record.relayFile = candidate;
        record.name = candidate.name;
        record.mimeType = candidate.type;
        record.size = candidate.size;
        return candidate;
      }
      record.relayFile = original;
      return original;
    } catch (error) {
      if (original.size > MAX_IMAGE_BYTES) throw error;
      record.relayFile = original;
      return original;
    } finally {
      try { bitmap?.close?.(); } catch {}
    }
  }

  async function upload(record) {
    if (record.uploadPromise) return record.uploadPromise;
    record.uploadPromise = (async () => {
      try {
        const file = await prepareImage(record);
        if (!record.dataUrl) record.dataUrl = await readDataUrl(file);
        const response = await background({
          type: "relay_image",
          data: record.dataUrl,
          mimeType: record.mimeType,
          name: record.name,
        });
        if (!response?.ok || !/^https?:\/\//i.test(response.url || "")) {
          throw new Error(response?.error || "The bridge did not return an image URL.");
        }
        record.id = response.id;
        record.url = response.url;
        record.size = Number(response.size) || file.size;
        record.mimeType = String(response.mimeType || file.type || record.mimeType);
        record.expiresAt = Date.parse(response.expiresAt || "") ||
          Date.now() + DEFAULT_MAX_AGE_MS;
        record.error = null;
        return record;
      } catch (error) {
        record.error = String(error?.message || error);
        record.url = "";
        return null;
      } finally {
        // Do not retain a base64 copy for the rest of a long chat. The File/Blob
        // can be read again if the short-lived bridge URL needs refreshing.
        record.dataUrl = "";
        record.uploadPromise = null;
      }
    })();
    return record.uploadPromise;
  }

  function addFile(file, source) {
    if (!supportedImage(file)) return null;
    const now = Date.now();
    const signature = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
    const previousAt = recentSignatures.get(signature) || 0;
    if (now - previousAt < 2_000) return null;
    recentSignatures.set(signature, now);
    for (const [key, at] of recentSignatures) {
      if (now - at > 10_000) recentSignatures.delete(key);
    }
    const record = {
      captureId: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      file,
      name: file.name || `viewcoder-image-${now}`,
      mimeType: file.type.toLowerCase(),
      size: file.size,
      originalSize: file.size,
      capturedAt: now,
      source,
      dataUrl: "",
      id: "",
      url: "",
      expiresAt: 0,
      used: false,
      error: null,
      uploadPromise: null,
      relayFile: null,
      optimized: false,
    };
    records.push(record);
    while (records.length > MAX_RECORDS) records.shift();
    void upload(record);
    return record;
  }

  function addFiles(list, source) {
    for (const file of Array.from(list || [])) addFile(file, source);
  }

  document.addEventListener("change", (event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === "file") {
      addFiles(input.files, "picker");
    }
  }, true);

  document.addEventListener("paste", (event) => {
    addFiles(event.clipboardData?.files, "paste");
  }, true);

  document.addEventListener("drop", (event) => {
    addFiles(event.dataTransfer?.files, "drop");
  }, true);

  async function latest(options = {}) {
    const maxAgeMs = Math.max(5_000, Number(options.maxAgeMs) || DEFAULT_MAX_AGE_MS);
    const waitMs = Math.max(0, Number(options.waitMs) || 0);
    const deadline = Date.now() + waitMs;
    do {
      const now = Date.now();
      const record = [...records].reverse().find(
        (entry) => !entry.used && now - entry.capturedAt <= maxAgeMs,
      );
      if (record) {
        if (options.refresh === true || !record.url || record.expiresAt <= now + 30_000) {
          await upload(record);
        }
        if (record.url) {
          return {
            captureId: record.captureId,
            id: record.id,
            url: record.url,
            name: record.name,
            mimeType: record.mimeType,
            size: record.size,
            originalSize: record.originalSize,
            optimized: record.optimized,
            width: record.optimizedWidth || record.width || 0,
            height: record.optimizedHeight || record.height || 0,
            capturedAt: record.capturedAt,
            expiresAt: record.expiresAt,
          };
        }
      }
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 120));
    } while (true);
  }

  function markUsed(captureId) {
    const record = records.find((entry) => entry.captureId === captureId);
    if (record) record.used = true;
  }

  globalThis.ViewCoderImageRelay = Object.freeze({
    latest,
    markUsed,
    captureFiles(files, source = "manual") {
      addFiles(files, source);
    },
    snapshot() {
      return records.map(({ file, relayFile, dataUrl, uploadPromise, ...record }) => ({ ...record }));
    },
  });
})();
