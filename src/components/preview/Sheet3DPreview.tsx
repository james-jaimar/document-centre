import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, Environment, Lightformer } from "@react-three/drei";
type OrbitControlsImpl = React.ComponentRef<typeof OrbitControls>;
import * as THREE from "three";
import { RotateCcw, FlipHorizontal2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PreviewComponentProps } from "./previewTypes";
import { sheetFaces, sheetSize } from "@/lib/preview/sheet3d";
import { sheetTextureCanvas } from "@/lib/preview/sheetTexture";

interface Props extends PreviewComponentProps { paperGsm?: number | null; kind: "card" | "flyer" }

function ViewControls({ w, h, view }: { w: number; h: number; view: { side: "front" | "back" | "reset"; revision: number } }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera, size, invalidate } = useThree();
  const distance = Math.max(h, w / (size.width / Math.max(1, size.height))) / (2 * Math.tan(32 * Math.PI / 360) * 0.8);
  useEffect(() => {
    camera.position.set(view.side === "reset" ? distance * 0.12 : 0, view.side === "reset" ? distance * 0.06 : 0, view.side === "back" ? -distance : distance);
    camera.lookAt(0, 0, 0);
    controls.current?.target.set(0, 0, 0); controls.current?.update(); invalidate();
  }, [camera, distance, invalidate, view]);
  return <OrbitControls ref={controls} makeDefault enablePan={false} enableDamping={false} minDistance={distance * 0.55} maxDistance={distance * 2.5} />;
}

export default function Sheet3DPreview({ urls, pdfSources, currentPage, width, height, pageRoles = [], duplexFlags = [], colorFlags, bleedFlags, canvasSizeMm, pdfSizeMm, pageAspectRatio, scaleMode = "fit", trimCrop, effects, paperGsm, kind }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [maps, setMaps] = useState<THREE.CanvasTexture[] | null>(null);
  const [error, setError] = useState(false);
  const [view, setView] = useState<{ side: "front" | "back" | "reset"; revision: number }>({ side: "reset", revision: 0 });
  const faces = sheetFaces(currentPage, pageRoles, duplexFlags, Math.max(urls.length, pdfSources?.length ?? 0));
  const size = sheetSize(canvasSizeMm, pdfSizeMm, pageAspectRatio ?? (kind === "card" ? 1.8 : 210 / 297));
  const long = Math.max(size.widthMm, size.heightMm);
  const w = size.widthMm / long * 2, h = size.heightMm / long * 2;
  const d = (paperGsm ? paperGsm / 1000 : kind === "card" ? 0.35 : 0.15) / long * 2;
  const tokens = useMemo(() => {
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => `hsl(${css.getPropertyValue(name).trim()})`;
    return { paper: token("--print-paper"), core: token("--print-paper-core"), light: token("--print-light") };
  }, []);
  useEffect(() => {
    let alive = true;
    const textures: THREE.CanvasTexture[] = [];
    setMaps(null); setError(false);
    if (host.current) delete host.current.dataset.sceneReady;
    Promise.all([faces.front, faces.back].map((index) => sheetTextureCanvas({
      url: index === null ? undefined : urls[index], pdf: index === null ? null : pdfSources?.[index],
      crop: trimCrop, size, mode: scaleMode, mono: index === null ? false : colorFlags?.[index] === false,
      paper: tokens.paper, inset: index === null ? false : bleedFlags?.[index] === false,
    }))).then((canvases) => {
      if (!alive) return;
      canvases.forEach((c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; textures.push(t); });
      setMaps(textures);
    }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; textures.forEach((t) => t.dispose()); };
  }, [faces.front, faces.back, urls, pdfSources, trimCrop, size.widthMm, size.heightMm, scaleMode, colorFlags, bleedFlags, tokens]);
  const action = (side: "front" | "back" | "reset") => setView((v) => ({ side, revision: v.revision + 1 }));
  const roughness = effects?.coverLamination === "gloss" ? 0.25 : 0.85;
  return <div className="flex flex-col min-h-0" style={{ width, height }}>
    <div ref={host} className="relative w-full flex-1 min-h-0 touch-none cursor-grab active:cursor-grabbing" role="img" aria-label={`Rotatable 3D ${kind === "card" ? "business card" : "flyer"} preview`}>
      {error ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Artwork could not be loaded. Switch to the flat preview or reopen 3D.</div> : !maps ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading artwork…</div> : <Canvas frameloop="demand" flat dpr={[1, 2]} camera={{ position: [0, 0, 5], fov: 32 }} gl={{ antialias: true }}>
        <ambientLight intensity={1.4} />
        <directionalLight color={tokens.light} position={[2, 3, 4]} intensity={1.5} />
        <directionalLight color={tokens.light} position={[-2, 1, -4]} intensity={1.5} />
        <Environment resolution={64}><Lightformer color={tokens.light} intensity={1} position={[0, 3, 2]} scale={[5, 5, 1]} /></Environment>
        <mesh onAfterRender={() => { if (host.current && !host.current.dataset.sceneReady) host.current.dataset.sceneReady = "true"; }}>
          <boxGeometry args={[w, h, d]} />
          {[0, 1, 2, 3].map((i) => <meshStandardMaterial key={i} attach={`material-${i}`} color={tokens.core} roughness={1} />)}
          <meshStandardMaterial attach="material-4" map={maps[0]} roughness={roughness} />
          <meshStandardMaterial attach="material-5" map={maps[1]} roughness={roughness} />
        </mesh>
        <ViewControls w={w} h={h} view={view} />
      </Canvas>}
    </div>
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 pt-2 pb-1">
      <Button size="sm" variant="outline" onClick={() => action("front")} disabled={!maps}>Front</Button>
      <Button size="sm" variant="outline" onClick={() => action("back")} disabled={!maps}><FlipHorizontal2 className="mr-1 h-4 w-4" />Back</Button>
      <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Reset 3D view" title="Reset 3D view" onClick={() => action("reset")} disabled={!maps}><RotateCcw className="h-4 w-4" /></Button>
    </div>
  </div>;
}