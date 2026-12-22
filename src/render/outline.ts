import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Hand-drawn edges for the isometric look: dark ink on silhouettes and a light bevel on convex
 * corners. An orthographic depth buffer is linear, so a flat face has zero second derivative and
 * edges fall straight out of the depth the scene pass already wrote. No extra scene render is needed.
 *
 * Must run directly after the RenderPass, while the read buffer still holds the scene's depth.
 */
export class OutlinePass extends Pass {
  private material: THREE.ShaderMaterial;
  private quad: FullScreenQuad;

  constructor(private camera: THREE.OrthographicCamera) {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        texel: { value: new THREE.Vector2() },
        near: { value: 0 },
        range: { value: 1 },
        unitsPerPixel: { value: 1 },
        halfHeight: { value: 1 },
        // World height along the camera's position, up axis and view axis.
        heightBasis: { value: new THREE.Vector3() },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        uniform sampler2D tDiffuse; uniform sampler2D tDepth;
        uniform vec2 texel; uniform float near; uniform float range;
        uniform float unitsPerPixel; uniform float halfHeight; uniform vec3 heightBasis;
        varying vec2 vUv;
        float depthAt(vec2 o) { return near + texture2D(tDepth, vUv + o * texel).r * range; }
        void main() {
          vec4 color = texture2D(tDiffuse, vUv);
          float c = depthAt(vec2(0.0));
          float h = depthAt(vec2(1.0, 0.0)) + depthAt(vec2(-1.0, 0.0)) - 2.0 * c;
          float v = depthAt(vec2(0.0, 1.0)) + depthAt(vec2(0.0, -1.0)) - 2.0 * c;
          float bend = (abs(h) > abs(v) ? h : v) / unitsPerPixel;
          float ink = smoothstep(3.0, 5.5, abs(bend));
          float bevel = smoothstep(0.9, 1.7, bend) * (1.0 - ink);
          float crease = smoothstep(0.9, 1.7, -bend) * (1.0 - ink);
          // The hazy city far below the board stays soft and unlined.
          float y = heightBasis.x + heightBasis.y * (vUv.y * 2.0 - 1.0) * halfHeight + heightBasis.z * c;
          float onBoard = step(-6.0, y);
          // Solid effects write zero alpha: they cover the ink of anything behind them.
          onBoard *= clamp(color.a, 0.0, 1.0);
          color.a = 1.0;
          color.rgb *= 1.0 + onBoard * bevel * 0.45;
          color.rgb *= 1.0 - onBoard * (ink * 0.82 + crease * 0.35);
          gl_FragColor = color;
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const cam = this.camera;
    const u = this.material.uniforms;
    const m = cam.matrixWorld.elements;
    u.tDiffuse!.value = readBuffer.texture;
    u.tDepth!.value = readBuffer.depthTexture;
    u.texel!.value.set(1 / readBuffer.width, 1 / readBuffer.height);
    u.near!.value = cam.near;
    u.range!.value = cam.far - cam.near;
    u.unitsPerPixel!.value = (cam.top - cam.bottom) / readBuffer.height;
    u.halfHeight!.value = (cam.top - cam.bottom) / 2;
    // The frustum may be off-centre vertically; fold that offset into the base height.
    u.heightBasis!.value.set(m[13]! + (m[5]! * (cam.top + cam.bottom)) / 2, m[5], -m[9]!);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.quad.dispose();
  }
}
