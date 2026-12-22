// Lazily-loaded three.js view of the exact meshes that will be exported.
// It draws only when something moves, so an open preview costs no battery.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from './geometry';

export class Viewer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 20, 1500);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private material = new THREE.MeshStandardMaterial({ color: 0x6fa8e8, roughness: 0.55, metalness: 0, vertexColors: true });
  private raf = 0;
  private parts = 0;
  /** 0 = side A up, 1 = turned over; `flipTo` is where the flip is heading. */
  private flip = 0;
  private flipTo = 0;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.domElement.setAttribute('role', 'img');
    host.append(this.renderer.domElement);
    // A low raking light so the pins and lettering cast readable shading.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8090a8, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-150, 110, 80);
    this.scene.add(key, this.group);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.request());
    // Let a vertical swipe on a phone keep scrolling the page; sideways turns the record.
    this.renderer.domElement.style.touchAction = 'pan-y';
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  /** Draw a frame soon (and keep going while anything is still moving). */
  private request(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const d = this.flipTo - this.flip;
      if (d) this.flip = Math.abs(d) < 0.004 ? this.flipTo : this.flip + d * 0.16;
      this.group.rotation.x = this.flip * Math.PI;
      const moving = this.controls.update();
      this.renderer.render(this.scene, this.camera);
      if (moving || this.flip !== this.flipTo) this.request();
    });
  }

  private resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.request();
  }

  /** Turn the record over. Returns true when side B is up. */
  turnOver(): boolean {
    this.flipTo = this.flipTo ? 0 : 1;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.flip = this.flipTo;
    this.request();
    return this.flipTo === 1;
  }

  show(meshes: MeshData[]): void {
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.group.clear();
    const gap = 8;
    const widths = meshes.map((m) => m.bbox.max[0] - m.bbox.min[0]);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (meshes.length - 1);
    let x = -total / 2;
    meshes.forEach((m, i) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
      const flat = geo.toNonIndexed();
      flat.computeVertexNormals();
      // Shade by depth below the nearer face, so grooves, label and lettering read at a glance.
      const pos = flat.getAttribute('position');
      const shade = new Float32Array(pos.count * 3);
      for (let v = 0; v < pos.count; v++) {
        const z = pos.getZ(v);
        const depth = Math.max(0, Math.min(m.bbox.max[2] - z, z - m.bbox.min[2]));
        shade.fill(1 - 0.5 * Math.min(1, depth / 1.2), v * 3, v * 3 + 3);
      }
      flat.setAttribute('color', new THREE.BufferAttribute(shade, 3));
      const mesh = new THREE.Mesh(flat, this.material);
      // Centred on its thickness, so it turns over in place.
      mesh.position.set(x + widths[i] / 2, 0, -(m.bbox.max[2] + m.bbox.min[2]) / 2);
      x += widths[i] + gap;
      this.group.add(mesh);
    });
    // Frame the record when the number of parts changes; otherwise keep the user's view.
    if (meshes.length !== this.parts) {
      this.flip = this.flipTo = 0;
      this.parts = meshes.length;
      const fit = Math.max(total / Math.min(1.9, this.camera.aspect || 1), 122);
      this.camera.position.set(0, -fit * 0.95, fit * 1.95);
      this.controls.minDistance = 60;
      this.controls.maxDistance = fit * 4;
      this.controls.target.set(0, 0, 0);
    }
    this.request();
  }
}
