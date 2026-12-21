"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

interface LiquidChromeCanvasProps {
  energy?: number;
  crossfading?: boolean;
  paused?: boolean;
  accentHex?: string;
  subtle?: boolean;
}

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uSurge;
  uniform vec2 uPointer;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying float vDisplacement;

  // Compact 3D Simplex-like harmonic displacement for liquid mercury
  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  float fbmMetal(vec3 p, float t) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * gyroid(p + vec3(t * 0.42, -t * 0.31, t * 0.27));
      p = p * 1.95 + vec3(1.7, 2.3, -1.2);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    float amp = 0.14 + (uEnergy / 10.0) * 0.18 + uSurge * 0.22;
    float speed = 0.55 + (uEnergy / 10.0) * 0.85 + uSurge * 1.4;
    vec3 samplePos = position * (1.55 + uSurge * 0.4) + vec3(uPointer.x * 0.45, uPointer.y * 0.45, 0.0);
    float disp = fbmMetal(samplePos, uTime * speed) * amp;

    // Approximate perturbed normal via central differences
    float eps = 0.03;
    float dx = fbmMetal(samplePos + vec3(eps, 0.0, 0.0), uTime * speed) * amp - disp;
    float dy = fbmMetal(samplePos + vec3(0.0, eps, 0.0), uTime * speed) * amp - disp;
    float dz = fbmMetal(samplePos + vec3(0.0, 0.0, eps), uTime * speed) * amp - disp;

    vec3 displaced = position + normal * disp;
    vec3 perturbedNormal = normalize(normal - vec3(dx, dy, dz) * 3.2);

    vDisplacement = disp;
    vNormal = normalize(normalMatrix * perturbedNormal);
    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uSurge;
  uniform float uPaused;
  uniform vec3 uAccent;
  uniform float uSubtle;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying float vDisplacement;

  // Procedural chrome studio reflection environment
  vec3 sampleChromeEnv(vec3 R) {
    float y = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
    float bands = sin(R.x * 7.0 + uTime * 0.4) * 0.5 + 0.5;
    float horizon = exp(-abs(R.y) * 5.2);

    vec3 darkVoid = vec3(0.02, 0.025, 0.04);
    vec3 brushedSilver = vec3(0.84, 0.89, 0.96);
    vec3 studioStrip = mix(vec3(0.18, 0.22, 0.30), brushedSilver, smoothstep(0.42, 0.95, bands));

    vec3 col = mix(darkVoid, studioStrip, smoothstep(0.15, 0.88, y));
    col += horizon * uAccent * (0.45 + uSurge * 0.5);
    col += pow(max(0.0, dot(R, normalize(vec3(0.6, 0.85, 0.5)))), 18.0) * vec3(1.0);
    col += pow(max(0.0, dot(R, normalize(vec3(-0.7, -0.35, 0.6)))), 10.0) * uAccent * 0.85;
    return col;
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 R = reflect(-V, N);

    float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.8);
    vec3 env = sampleChromeEnv(R);

    // Thin-film liquid-metal iridescence along ridges
    float film = vDisplacement * 14.0 + fresnel * 3.2 + uTime * 0.25;
    vec3 irid = 0.5 + 0.5 * cos(film + vec3(0.0, 2.094, 4.188));

    vec3 mercuryBase = env * (0.86 + 0.25 * vDisplacement);
    vec3 rimGlow = mix(uAccent, irid, 0.35) * fresnel * (1.15 + uSurge * 0.8);

    vec3 finalColor = mercuryBase + rimGlow;
    if (uPaused > 0.5) {
      float lum = dot(finalColor, vec3(0.299, 0.587, 0.114));
      finalColor = mix(vec3(lum * 0.72), finalColor, 0.25);
    }

    float alpha = mix(0.54, 0.26, uSubtle);
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

export function LiquidChromeCanvas({
  energy = 6,
  crossfading = false,
  paused = false,
  accentHex = "#00f0ff",
  subtle = false,
}: LiquidChromeCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ energy, crossfading, paused, accentHex, subtle });
  stateRef.current = { energy, crossfading, paused, accentHex, subtle };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    const isMobile =
      typeof window !== "undefined" &&
      (window.innerWidth < 768 || navigator.hardwareConcurrency <= 4);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5));
    renderer.setSize(el.clientWidth || window.innerWidth, el.clientHeight || window.innerHeight);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.transform = "translateZ(0)";
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      42,
      (el.clientWidth || window.innerWidth) / (el.clientHeight || window.innerHeight),
      0.1,
      100,
    );
    camera.position.set(0, 0, 5.2);

    const uniforms = {
      uTime: { value: 0 },
      uEnergy: { value: stateRef.current.energy },
      uSurge: { value: 0 },
      uPaused: { value: stateRef.current.paused ? 1 : 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uAccent: { value: new THREE.Color(stateRef.current.accentHex) },
      uSubtle: { value: stateRef.current.subtle ? 1 : 0 },
    };

    const geo = new THREE.IcosahedronGeometry(1.58, isMobile ? 22 : 34);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms,
      transparent: true,
    });

    const blob = new THREE.Mesh(geo, mat);
    blob.position.set(1.55, 0.1, -0.55);
    scene.add(blob);

    // Orbiting chrome mercury droplets
    const dropGeo = new THREE.SphereGeometry(0.04, 16, 16);
    const dropMat = new THREE.MeshBasicMaterial({
      color: 0xc4b5fd,
      transparent: true,
      opacity: 0.2,
    });
    const dropCount = isMobile ? 8 : 12;
    const drops: { mesh: THREE.Mesh; radius: number; speed: number; phase: number; yAmp: number }[] = [];
    for (let i = 0; i < dropCount; i++) {
      const mesh = new THREE.Mesh(dropGeo, dropMat);
      const scale = 0.4 + ((i * 7) % 11) * 0.14;
      mesh.scale.setScalar(scale);
      scene.add(mesh);
      drops.push({
        mesh,
        radius: 2.0 + (i % 5) * 0.42,
        speed: 0.22 + (i % 4) * 0.1,
        phase: (i / dropCount) * Math.PI * 2,
        yAmp: 0.3 + (i % 3) * 0.18,
      });
    }

    const pointerTarget = new THREE.Vector2(0, 0);
    const onPointerMove = (ev: PointerEvent) => {
      pointerTarget.x = (ev.clientX / window.innerWidth) * 2 - 1;
      pointerTarget.y = -((ev.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onResize = () => {
      if (!renderer || !el) return;
      const w = el.clientWidth || window.innerWidth;
      const h = el.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    const clock = new THREE.Clock();
    const targetAccent = new THREE.Color();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (document.hidden) {
        clock.getDelta();
        return;
      }
      const dt = Math.min(clock.getDelta(), 0.05);
      const cur = stateRef.current;

      // Frame-rate independent exponential damping for identical smoothness on 60/120/144Hz
      const damp = (rate: number) => 1 - Math.exp(-rate * dt);

      if (!prefersReduced && !cur.paused) {
        uniforms.uTime.value += dt * 0.85;
      }
      uniforms.uEnergy.value += (cur.energy - uniforms.uEnergy.value) * damp(4.5);
      uniforms.uSurge.value += ((cur.crossfading ? 1 : 0) - uniforms.uSurge.value) * damp(5.2);
      uniforms.uPaused.value += ((cur.paused ? 1 : 0) - uniforms.uPaused.value) * damp(6.0);
      uniforms.uSubtle.value += ((cur.subtle ? 1 : 0) - uniforms.uSubtle.value) * damp(5.0);
      uniforms.uPointer.value.lerp(pointerTarget, damp(3.8));

      targetAccent.set(cur.accentHex || "#00f0ff");
      uniforms.uAccent.value.lerp(targetAccent, damp(3.5));

      blob.rotation.y += dt * (cur.paused ? 0.015 : 0.13 + cur.energy * 0.016);
      blob.rotation.x = uniforms.uPointer.value.y * 0.2;
      blob.position.x = (cur.subtle ? 2.1 : 1.98) + uniforms.uPointer.value.x * 0.18;
      blob.position.y = (cur.subtle ? 0.1 : 0.44) + uniforms.uPointer.value.y * 0.12;

      const t = uniforms.uTime.value;
      for (const d of drops) {
        const angle = t * d.speed + d.phase;
        d.mesh.position.set(
          blob.position.x + Math.cos(angle) * d.radius,
          blob.position.y + Math.sin(angle * 1.3) * d.yAmp,
          blob.position.z + Math.sin(angle) * d.radius * 0.7,
        );
      }

      renderer?.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      geo.dispose();
      mat.dispose();
      dropGeo.dispose();
      dropMat.dispose();
      renderer?.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      style={{ zIndex: -1 }}
      className="pointer-events-none fixed inset-0 overflow-hidden bg-[radial-gradient(ellipse_90%_70%_at_75%_30%,rgba(196,181,253,0.1),transparent_65%),radial-gradient(ellipse_80%_60%_at_15%_85%,rgba(245,240,232,0.05),transparent_60%)]"
    />
  );
}
