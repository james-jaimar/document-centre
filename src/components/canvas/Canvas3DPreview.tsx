import { useEffect, useMemo, useRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { ContactShadows, OrbitControls } from "@react-three/drei";
type OrbitControlsImpl = React.ComponentRef<typeof OrbitControls>;
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import * as THREE from "three";
import type { CanvasTransformState } from "@/lib/canvasPrints/types";
import { renderFaceBitmaps } from "@/lib/canvasPrints/renderWrap";

const PREVIEW_DPI = 96;

interface Props {
  image: HTMLImageElement | HTMLCanvasElement | null;
  state: CanvasTransformState;
}


/**
 * Real 3D preview of a stretched canvas print — six textured faces of a box,
 * lit and shadowed, with full orbit rotation and bounded zoom.
 */
export default function Canvas3DPreview({ image, state }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const controls = useRef<OrbitControlsImpl>(null);
  if (!image) {
    return (
      <div className="w-full h-full rounded-lg bg-muted flex items-center justify-center border">
        <p className="text-sm text-muted-foreground">Upload an image to see the finished canvas.</p>
      </div>
    );
  }

  return (
    <div ref={host} className="relative w-full h-full rounded-lg bg-muted border overflow-hidden touch-none cursor-grab active:cursor-grabbing" role="img" aria-label="Rotatable 3D canvas print preview">

      <Canvas
        shadows
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [1.2, 0.9, 1.8], fov: 32 }}
        gl={{ antialias: true, preserveDrawingBuffer: false }}
      >
        <ambientLight intensity={0.75} />
        <hemisphereLight args={["#fff4e6", "#2a3550", 0.55]} />
        <directionalLight
          position={[3, 4, 2]}
          intensity={1.1}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />
        <directionalLight position={[-2, 2, -1]} intensity={0.35} />

        <CanvasBox image={image} state={state} onReady={() => { if (host.current) host.current.dataset.sceneReady = "true"; }} />
        <CanvasControls controls={controls} state={state} />
        <ContactShadows
          position={[0, -0.55, 0]}
          opacity={0.42}
          blur={2.4}
          scale={4}
          far={2}
        />
      </Canvas>
      <Button size="icon" variant="outline" className="absolute bottom-3 right-3 h-8 w-8" aria-label="Reset canvas view" title="Reset canvas view" onClick={() => controls.current?.reset()}><RotateCcw className="h-4 w-4" /></Button>
    </div>
  );
}

function CanvasControls({ controls, state }: { controls: React.RefObject<OrbitControlsImpl>; state: CanvasTransformState }) {
  const { camera, size, invalidate } = useThree();
  const longest = Math.max(state.frontWidthMm, state.frontHeightMm);
  const w = state.frontWidthMm / longest, h = state.frontHeightMm / longest;
  // Fit the whole bounding sphere so free rotation doesn't clip the corners.
  const radius = Math.hypot(w, h, state.wrapMm / longest) / 2;
  const halfFov = Math.atan(Math.tan(32 * Math.PI / 360) * Math.min(1, size.width / Math.max(1, size.height)));
  const distance = radius / (Math.sin(halfFov) * 0.9);
  useEffect(() => {
    camera.position.set(distance * 0.38, distance * 0.2, distance);
    controls.current?.target.set(0, 0, 0); controls.current?.update(); controls.current?.saveState(); invalidate();
  }, [camera, controls, distance, invalidate]);
  return <OrbitControls ref={controls} makeDefault enablePan={false} enableDamping minDistance={distance * 0.6} maxDistance={distance * 2.5} />;
}

/** The physical canvas box — six materials backed by CanvasTexture. */
function CanvasBox({ image, state, onReady }: { image: HTMLImageElement | HTMLCanvasElement; state: CanvasTransformState; onReady: () => void }) {

  // Compute physical dimensions in world units. Longest edge normalised to 1.
  const dims = useMemo(() => {
    const longEdgeMm = Math.max(state.frontWidthMm, state.frontHeightMm);
    const w = state.frontWidthMm / longEdgeMm;
    const h = state.frontHeightMm / longEdgeMm;
    const d = state.wrapMm / longEdgeMm; // real depth relative to face
    return { w, h, d };
  }, [state.frontWidthMm, state.frontHeightMm, state.wrapMm]);

  // For colour_wrap the side strips are a flat colour — render them with a
  // material colour instead of re-rasterising six bitmaps on every pick.
  const flatSideColour =
    state.wrapMode === "colour_wrap" ? (state.wrapColorHex || "#ffffff") : null;

  // Rebuild bitmaps only when inputs that affect the artwork change.
  const bitmaps = useMemo(
    () => renderFaceBitmaps(image, state, PREVIEW_DPI),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      image,
      state.frontWidthMm,
      state.frontHeightMm,
      state.wrapMm,
      state.bleedMm,
      state.wrapMode,
      // Colour only affects flat side materials now — no re-raster needed.
      flatSideColour ? "flat" : state.wrapColorHex,
      state.imageScale,
      state.imageX,
      state.imageY,
      state.imageRotation,
    ],
  );

  const textures = useMemo(() => {
    const make = (c: HTMLCanvasElement) => {
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    };
    return {
      front: make(bitmaps.front),
      back: make(bitmaps.back),
      top: make(bitmaps.top),
      bottom: make(bitmaps.bottom),
      left: make(bitmaps.left),
      right: make(bitmaps.right),
    };
  }, [bitmaps]);

  // Dispose old textures on swap.
  useEffect(() => {
    return () => {
      Object.values(textures).forEach((t) => t.dispose());
    };
  }, [textures]);

  // BoxGeometry face material order: +x (right), -x (left), +y (top), -y (bottom), +z (front), -z (back).
  const materials = useMemo(() => {
    const side = (map: THREE.Texture) =>
      flatSideColour
        ? new THREE.MeshStandardMaterial({ color: flatSideColour, roughness: 0.85, metalness: 0 })
        : new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 });
    return [
      side(textures.right),
      side(textures.left),
      side(textures.top),
      side(textures.bottom),
      new THREE.MeshStandardMaterial({ map: textures.front, roughness: 0.78, metalness: 0 }),
      new THREE.MeshStandardMaterial({ map: textures.back, roughness: 0.9, metalness: 0 }),
    ];
  }, [textures, flatSideColour]);


  useEffect(() => {
    return () => materials.forEach((m) => m.dispose());
  }, [materials]);

  return (
    <mesh castShadow receiveShadow material={materials} onAfterRender={onReady}>
      <boxGeometry args={[dims.w, dims.h, dims.d]} />
    </mesh>
  );
}
