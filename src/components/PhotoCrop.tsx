"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { PHOTO_MAX_BYTES, PHOTO_SIZE } from "@/shared/cars";
import ui from "./ui.module.css";
import styles from "./TripSettings.module.css";

const VIEW = 220;

/**
 * Crops a chosen photo to a circle: drag to move, slide to zoom. Makes a
 * square JPEG (PHOTO_SIZE a side) on the phone; only that is uploaded, never
 * the original or its details (the canvas drops location and camera data).
 */
export function PhotoCrop({ file, onDone, onCancel }: { file: File; onDone: (jpeg: Blob) => void; onCancel: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => setImg(image);
    image.onerror = () => setFailed(true);
    image.src = u;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address lives as long as the file
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // The image covers the circle at zoom 1; its shorter side fits.
  const base = img ? VIEW / Math.min(img.naturalWidth, img.naturalHeight) : 1;
  const scale = base * zoom;
  const w = img ? img.naturalWidth * scale : VIEW;
  const h = img ? img.naturalHeight * scale : VIEW;
  const clamp = (o: { x: number; y: number }) => ({
    x: Math.min(0, Math.max(VIEW - w, o.x)),
    y: Math.min(0, Math.max(VIEW - h, o.y)),
  });
  const pos = clamp(img ? { x: (VIEW - w) / 2 + offset.x, y: (VIEW - h) / 2 + offset.y } : { x: 0, y: 0 });

  function down(e: PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  }
  function move(e: PointerEvent) {
    if (!drag.current) return;
    // Keep the offset within what the clamp allows, so dragging back responds at once.
    const centre = { x: (VIEW - w) / 2, y: (VIEW - h) / 2 };
    const next = clamp({ x: centre.x + drag.current.ox + e.clientX - drag.current.x, y: centre.y + drag.current.oy + e.clientY - drag.current.y });
    setOffset({ x: next.x - centre.x, y: next.y - centre.y });
  }

  async function save() {
    if (!img) return;
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) return setFailed(true);
    const k = PHOTO_SIZE / VIEW;
    ctx.drawImage(img, pos.x * k, pos.y * k, w * k, h * k);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && blob.size <= PHOTO_MAX_BYTES) return onDone(blob);
    }
    setFailed(true);
  }

  if (failed) {
    return (
      <div className={styles.crop}>
        <p className={styles.hint}>That photo couldn&apos;t be opened. Try another.</p>
        <button type="button" className={ui.secondary} onClick={onCancel}>
          Back
        </button>
      </div>
    );
  }

  return (
    <div className={styles.crop}>
      <div
        className={styles.cropView}
        style={{ width: VIEW, height: VIEW }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {url && img && (
          // eslint-disable-next-line @next/next/no-img-element -- a local photo being cropped, never served
          <img src={url} alt="" draggable={false} style={{ position: "absolute", left: pos.x, top: pos.y, width: w, height: h }} />
        )}
        <span className={styles.cropRing} aria-hidden="true" />
      </div>
      <label className={styles.zoom}>
        <span className={styles.hint}>Zoom</span>
        <input type="range" name="photo-zoom" min={1} max={3} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
      </label>
      <p className={styles.hint}>Drag to put the face in the circle.</p>
      <div className={styles.cropActions}>
        <button type="button" className={ui.button} onClick={() => void save()} disabled={!img}>
          Use this photo
        </button>
        <button type="button" className={ui.linkMuted} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
