import * as THREE from 'three';

const DROPS = 1300;
/** Fall velocity, in world units per second: steep, with a steady slant. */
const FALL = new THREE.Vector3(7, -38, 3);

/**
 * Slanted rain around the camera, moved entirely in the vertex shader. Drops wrap inside a box that
 * follows the view and grows with it, so density on screen is the same at every zoom level.
 */
export class Rain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Eased strength, 0..1. */
  intensity = 0;
  private time = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.attributes = { ...quad.attributes };
    const seeds = new Float32Array(DROPS * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        center: { value: new THREE.Vector3() },
        box: { value: new THREE.Vector3(1, 1, 1) },
        fall: { value: FALL },
        time: { value: 0 },
        pixel: { value: 0.05 },
      },
      vertexShader: `
        attribute vec4 aSeed;
        uniform vec3 center; uniform vec3 box; uniform vec3 fall; uniform float time; uniform float pixel;
        varying float vAlpha;
        void main() {
          // Three depths: near drops are longer, faster and brighter.
          float depth = floor(aSeed.w * 3.0) / 2.0;
          vec3 origin = center - box * 0.5;
          vec3 p = origin + mod(aSeed.xyz * box + fall * (0.75 + depth * 0.35) * time - origin, box);
          vec4 v = viewMatrix * vec4(p, 1.0);
          vec2 d = normalize((viewMatrix * vec4(fall, 0.0)).xy);
          v.xy += d * position.y * pixel * (9.0 + depth * 13.0) + vec2(-d.y, d.x) * position.x * pixel * 1.4;
          vAlpha = 0.16 + depth * 0.2;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4(0.62, 0.76, 1.0, vAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      // The streak basis is mirrored relative to the quad, so its winding is reversed.
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  update(dt: number, raining: boolean, center: THREE.Vector3, visibleHeight: number, visibleWidth: number, pixelsPerUnit: number): void {
    this.time += dt;
    const step = dt * 0.35;
    this.intensity += Math.max(-step, Math.min(step, (raining ? 1 : 0) - this.intensity));
    this.mesh.visible = this.intensity > 0.01;
    if (!this.mesh.visible) return;
    const span = Math.max(visibleWidth, visibleHeight * 1.8) * 1.25;
    const u = this.mesh.material.uniforms;
    u.center!.value.set(center.x, 8, center.z);
    u.box!.value.set(span, 30, span);
    u.time!.value = this.time;
    // Drops are sized in screen pixels so they stay fine lines when zoomed in.
    u.pixel!.value = 1 / pixelsPerUnit;
    this.mesh.geometry.instanceCount = Math.round(DROPS * this.intensity);
  }
}
