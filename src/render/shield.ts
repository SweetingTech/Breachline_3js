import * as THREE from 'three';

const MAX_HITS = 4;
const HIT_TIME = 0.8;

/**
 * Bastion dome made of hexagonal cells. It forms cell by cell from the ground up, and each hit sends
 * a ripple of lit cells across it.
 */
export class ShieldDome {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** 0 = absent, 1 = complete. */
  private form = 0;
  private up = false;
  private hits: THREE.Vector4[] = [];
  private nextHit = 0;

  constructor() {
    for (let i = 0; i < MAX_HITS; i++) this.hits.push(new THREE.Vector4(0, 1, 0, 9));
    const material = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(0x3dffd2) },
        charge: { value: 1 },
        time: { value: 0 },
        form: { value: 0 },
        hits: { value: this.hits },
      },
      vertexShader: `
        varying vec3 vP; varying vec3 vV;
        void main() {
          vP = position;
          // Orthographic: every fragment is seen along the camera's own axis. The dome is never rotated.
          vV = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 color; uniform float charge; uniform float time; uniform float form;
        uniform vec4 hits[${MAX_HITS}];
        varying vec3 vP; varying vec3 vV;
        const float CELLS = 5.5;
        const vec2 S = vec2(1.0, 1.7320508);
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          // Unroll the dome onto a plane (equal-area) and lay a hex grid over it.
          vec3 n = normalize(vP);
          vec2 plane = n.xz / max(length(n.xz), 1e-4) * sqrt(max(0.0, 2.0 - 2.0 * n.y)) * CELLS;
          vec4 c = floor(vec4(plane, plane - vec2(0.5, 1.0)) / S.xyxy) + 0.5;
          vec4 h = vec4(plane - c.xy * S, plane - (c.zw + 0.5) * S);
          bool first = dot(h.xy, h.xy) < dot(h.zw, h.zw);
          vec2 local = first ? h.xy : h.zw;
          vec2 id = plane - local;
          vec2 k = abs(local);
          float border = 0.5 - max(dot(k, S * 0.5), k.x);
          // Everything below is constant per cell, for flat stepped facets.
          float r = length(id) / CELLS;
          float theta = 2.0 * asin(min(1.0, r * 0.5));
          vec3 facet = vec3(id / max(length(id), 1e-4) * sin(theta), cos(theta)).xzy;
          float rnd = hash(floor(id * 4.0 + 0.5));
          float appear = form * 1.25 - ((1.0 - r / 1.4143) * 0.85 + rnd * 0.15);
          if (appear < 0.0) discard;
          float fresh = 1.0 - smoothstep(0.0, 0.2, appear);
          float rim = pow(1.0 - abs(dot(facet, vV)), 2.0);
          float wave = 0.0;
          for (int i = 0; i < ${MAX_HITS}; i++) {
            float age = hits[i].w;
            if (age > ${HIT_TIME.toFixed(1)}) continue;
            float d = acos(clamp(dot(facet, hits[i].xyz), -1.0, 1.0));
            float fade = 1.0 - age / ${HIT_TIME.toFixed(1)};
            wave += (1.0 - smoothstep(0.0, 0.22, abs(d - age * 2.4))) * fade;
            wave += (1.0 - smoothstep(0.0, 0.3, d)) * fade * fade;
          }
          float shimmer = step(0.94, hash(floor(id * 4.0 + 0.5) + floor(time * 3.0)));
          float level = 0.02 + rim * 0.36 + shimmer * 0.12 + min(wave, 1.2) * 0.75 + fresh * 0.6;
          level = floor(level * 8.0 + 0.5) / 8.0;
          float line = step(border, 0.045);
          float a = (level + line * (0.13 + rim * 0.5 + min(wave, 1.0) * 0.3)) * (0.45 + 0.55 * charge);
          gl_FragColor = vec4(mix(color, vec3(1.0), min(1.0, wave * 0.6 + fresh * 0.5)) * 1.15, min(a, 0.95));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), material);
  }

  /** Starts a ripple. `direction` points from the dome's centre towards the attacker. */
  hit(direction: THREE.Vector3): void {
    const h = this.hits[this.nextHit]!;
    this.nextHit = (this.nextHit + 1) % MAX_HITS;
    h.set(direction.x, direction.y, direction.z, 0);
  }

  /** Advances the dome. Returns true on the frame the shield collapses. */
  update(dt: number, time: number, charge: number, radius: number): boolean {
    const wasUp = this.up;
    // Hysteresis: a broken dome needs some charge back before it re-forms, so it can't flicker.
    this.up = wasUp ? charge > 0.001 : charge > 0.12;
    const broke = wasUp && !this.up;
    this.form = this.up ? Math.min(1, this.form + dt * 1.1) : 0;
    for (const h of this.hits) h.w += dt;
    const u = this.mesh.material.uniforms;
    u.form!.value = this.form;
    u.charge!.value = charge;
    u.time!.value = time;
    this.mesh.scale.setScalar(radius);
    this.mesh.visible = this.up;
    return broke;
  }
}
