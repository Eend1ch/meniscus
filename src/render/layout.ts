// Layout of the Scene uniform block, shared by the simulation (which packs it) and the
// renderer (which uploads it). Must match scene.glsl.

export const MAX_DROPS = 40;
export const MAX_NECKS = 32;
export const MAX_BOXES = 4;

/** vec4 slots in the Scene uniform block. */
export const SCENE_VEC4 = 1 + MAX_DROPS * 3 + MAX_NECKS * 5 + MAX_BOXES * 3;

const N = 1 + MAX_DROPS * 3;
export const SCENE_OFFSETS = {
  info: 0,
  drop: 1,
  mode: 1 + MAX_DROPS,
  attr: 1 + MAX_DROPS * 2,
  neckA: N,
  neckB: N + MAX_NECKS,
  neckC: N + MAX_NECKS * 2,
  neckD: N + MAX_NECKS * 3,
  neckE: N + MAX_NECKS * 4,
  boxA: N + MAX_NECKS * 5,
  boxB: N + MAX_NECKS * 5 + MAX_BOXES,
  boxC: N + MAX_NECKS * 5 + MAX_BOXES * 2,
};
