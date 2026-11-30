// Builds printable record meshes with manifold-3d (exact, watertight booleans).

import Module from 'manifold-3d';
import type { CrossSection as CS, Manifold as M, ManifoldToplevel } from 'manifold-3d';
import { ENGRAVE_DEPTH, labelRaise } from './label';
import type { Profile } from './profiles';
import { partsFor, pinsForSide, type PartSpec, type RecordSpec, type SideSpec } from './record';

let wasm: Promise<ManifoldToplevel> | null = null;

/** Load the manifold WASM module once. `wasmUrl` is needed in the browser bundle. */
export function loadManifold(wasmUrl?: string): Promise<ManifoldToplevel> {
  if (!wasm) {
    wasm = Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined).then((m) => {
      m.setup();
      return m;
    });
  }
  return wasm;
}

export interface MeshData {
  name: string;
  /** xyz triples */
  positions: Float32Array;
  /** vertex index triples */
  indices: Uint32Array;
  volume: number;
  genus: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
}

const EPS = 0.05;

/**
 * 2D outline of the material removed for the grooves of one face:
 * concentric rings minus the pins that bridge them.
 */
function grooveSection(mf: ManifoldToplevel, p: Profile, side: SideSpec, mirror: boolean, reverse: boolean, seg: number): CS {
  const { CrossSection } = mf;
  const rings = p.grooves.map((r) =>
    CrossSection.circle(r + p.grooveWidth, seg).subtract(CrossSection.circle(r, seg)),
  );
  let grooves = CrossSection.union(rings);
  const pins = pinsForSide(p, side, reverse);
  if (pins.length) {
    const rects = pins.map((pin) => {
      // A pin overlaps neighbouring land slightly so it fuses cleanly.
      const angle = mirror ? -pin.angle : pin.angle;
      return CrossSection.square([pin.rOut - pin.rIn, p.pinWidth])
        .translate([pin.rIn, -p.pinWidth / 2])
        .rotate(angle);
    });
    grooves = grooves.subtract(CrossSection.union(rects));
  }
  return grooves;
}

function buildPart(mf: ManifoldToplevel, spec: RecordSpec, part: PartSpec): M {
  const { CrossSection, Manifold } = mf;
  const p = spec.profile;
  const seg = spec.segments;
  const t = part.thickness;

  // Disc outline with centre and drive holes.
  const holes = [CrossSection.circle(p.centerHoleD / 2, Math.max(48, seg / 4))];
  for (let i = 0; i < p.driveHoleCount; i++) {
    const a = (i * 2 * Math.PI) / p.driveHoleCount + Math.PI / 2;
    holes.push(
      CrossSection.circle(p.driveHoleD / 2, 32).translate([
        p.driveHoleOffset * Math.cos(a),
        p.driveHoleOffset * Math.sin(a),
      ]),
    );
  }
  const outline = CrossSection.circle(p.diameter / 2, seg).subtract(CrossSection.union(holes));
  let body: M = outline.extrude(t);

  const cuts: M[] = [];
  const recess = CrossSection.circle(p.recessD / 2, seg);
  if (part.recessTop && p.recessDepth > 0)
    cuts.push(recess.extrude(p.recessDepth + EPS).translate([0, 0, t - p.recessDepth]));
  if (part.recessBottom && p.recessDepth > 0)
    cuts.push(recess.extrude(p.recessDepth + EPS).translate([0, 0, -EPS]));
  if (part.top)
    cuts.push(
      grooveSection(mf, p, part.top, false, spec.reverse, seg)
        .extrude(p.grooveDepth + EPS)
        .translate([0, 0, t - p.grooveDepth]),
    );
  if (part.bottom)
    // The bottom face is read after flipping the disc about the X axis,
    // which maps angle θ to −θ, so its pattern is mirrored here.
    cuts.push(
      grooveSection(mf, p, part.bottom, true, spec.reverse, seg)
        .extrude(p.grooveDepth + EPS)
        .translate([0, 0, -EPS]),
    );
  if (cuts.length) body = body.subtract(Manifold.union(cuts));

  // Raised lettering on the centre label, standing on the recess floor.
  const raise = labelRaise(p);
  if (raise > 0.15) {
    const keepOut = (cs: CS) =>
      cs
        .intersect(CrossSection.circle(p.recessD / 2 - 0.4, seg))
        .subtract(CrossSection.union(holes.map((h) => h.offset(0.5, 'Round'))));
    const adds: M[] = [];
    if (part.recessTop && part.top?.label?.length)
      adds.push(keepOut(new CrossSection(part.top.label, 'NonZero')).extrude(raise + EPS).translate([0, 0, t - p.recessDepth - EPS]));
    if (part.bottom?.label?.length) {
      // Read after flipping about X, so mirror y.
      const mirrored = keepOut(new CrossSection(
        part.bottom.label.map((ct) => ct.map(([x, y]) => [x, -y] as [number, number])), 'NonZero'));
      if (part.recessBottom) adds.push(mirrored.extrude(raise + EPS).translate([0, 0, p.recessDepth - raise]));
      // No recess: the label faces the print bed, so engrave it instead of
      // standing it proud. Engraving prints cleanly on the bed with no supports.
      else body = body.subtract(mirrored.extrude(ENGRAVE_DEPTH + EPS).translate([0, 0, -EPS]));
    }
    if (adds.length) body = Manifold.union([body, ...adds]);
  }
  return body;
}

export async function buildRecord(spec: RecordSpec, wasmUrl?: string): Promise<MeshData[]> {
  const mf = await loadManifold(wasmUrl);
  return partsFor(spec).map((part) => {
    const solid = buildPart(mf, spec, part);
    const mesh = solid.getMesh();
    const n = mesh.numProp;
    const verts = mesh.vertProperties;
    const count = verts.length / n;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = verts[i * n];
      positions[i * 3 + 1] = verts[i * n + 1];
      positions[i * 3 + 2] = verts[i * n + 2];
    }
    const box = solid.boundingBox();
    const out: MeshData = {
      name: part.name,
      positions,
      indices: new Uint32Array(mesh.triVerts),
      volume: solid.volume(),
      genus: solid.genus(),
      bbox: { min: [...box.min] as [number, number, number], max: [...box.max] as [number, number, number] },
    };
    solid.delete();
    return out;
  });
}
