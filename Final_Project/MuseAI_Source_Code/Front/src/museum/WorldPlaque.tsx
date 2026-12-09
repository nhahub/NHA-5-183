import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useThree } from "@react-three/fiber";

/** Physical, depth-tested signage: its position and size never follow the camera. */
export default function WorldPlaque({ title, subtitle, position, rotation = 0, width, height, onClick }: {
  title: string; subtitle?: string; position: [number, number, number]; rotation?: number;
  width: number; height: number; onClick?: () => void;
}) {
  const { invalidate } = useThree();
  const { texture, redraw } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = Math.round(1024 * height / width);
    const ctx = canvas.getContext("2d")!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const redraw = () => {
      const w = canvas.width, h = canvas.height;
      ctx.fillStyle = "#0b0b0b";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#d4af37";
      ctx.lineWidth = 6;
      ctx.strokeRect(7, 7, w - 14, h - 14);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.direction = /[\u0600-\u06ff]/.test(title) ? "rtl" : "ltr";
      let size = Math.min(54, h * .2);
      let lines: string[] = [];
      // Fit complete names into up to three lines; long names use smaller lettering.
      do {
        ctx.font = `600 ${size}px Inter, 'Noto Sans Arabic', sans-serif`;
        lines = [""];
        for (const word of title.split(/\s+/)) {
          const i = lines.length - 1, next = (lines[i] + " " + word).trim();
          if (ctx.measureText(next).width > w - 90 && lines[i]) lines.push(word);
          else lines[i] = next;
        }
        if (lines.length <= 3) break;
        size -= 2;
      } while (size > 24);
      ctx.fillStyle = "#fff0c5";
      const center = subtitle ? h * .39 : h * .5;
      lines.forEach((line, i) => ctx.fillText(line, w / 2, center + (i - (lines.length - 1) / 2) * size * 1.25, w - 80));
      if (subtitle) {
        ctx.font = `400 ${Math.min(30, h * .115)}px Inter, 'Noto Sans Arabic', sans-serif`;
        ctx.fillStyle = "#c2a77a";
        ctx.fillText(subtitle, w / 2, h * .83, w - 80);
      }
      texture.needsUpdate = true;
    };
    redraw();
    return { texture, redraw };
  }, [title, subtitle, width, height]);
  useEffect(() => {
    let active = true;
    document.fonts.ready.then(() => { if (active) { redraw(); invalidate(); } });
    return () => { active = false; texture.dispose(); };
  }, [texture, redraw, invalidate]);
  return <mesh position={position} rotation={[0, rotation, 0]}
    onClick={onClick ? e => { e.stopPropagation(); onClick(); } : undefined}
    onPointerOver={onClick ? () => { document.body.style.cursor = "pointer"; } : undefined}
    onPointerOut={onClick ? () => { document.body.style.cursor = "auto"; } : undefined}>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial map={texture} toneMapped={false} depthTest depthWrite />
  </mesh>;
}
