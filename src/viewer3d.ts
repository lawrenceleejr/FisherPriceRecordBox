// Lazily-loaded three.js view of the exact meshes that will be exported.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from './geometry';

export class Viewer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 1, 2000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private ro: ResizeObserver;
  private raf = 0;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    host.append(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-80, 120, 160);
    this.scene.add(key);
    this.scene.add(this.group);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(0, -190, 170);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const loop = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  private resize(): void {
    const w = this.host.clientWidth || 400;
    const h = Math.round(Math.min(480, w * 0.6));
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  show(meshes: MeshData[]): void {
    this.group.clear();
    const gap = 8;
    let x = 0;
    const widths = meshes.map((m) => m.bbox.max[0] - m.bbox.min[0]);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (meshes.length - 1);
    x = -total / 2;
    meshes.forEach((m, i) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
      const flat = geo.toNonIndexed();
      flat.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0x7fa7d6, roughness: 0.65, metalness: 0 });
      const mesh = new THREE.Mesh(flat, mat);
      mesh.position.x = x + widths[i] / 2;
      x += widths[i] + gap;
      this.group.add(mesh);
    });
    const span = Math.max(130, total);
    this.camera.position.set(0, -span * 1.25, span * 1.15);
    this.controls.target.set(0, 0, 0);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
