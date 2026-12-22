// Layout of the Scene uniform block (toolbar glass), shared by the toolbar, which packs it, and the
// renderer, which uploads it. Must match scene.glsl. Drops are not in it: their outlines go to the
// GPU as a texture of line segments.

export const MAX_BOXES = 4;

/** vec4 slots in the Scene uniform block. */
export const SCENE_VEC4 = 1 + MAX_BOXES * 3;

export const SCENE_OFFSETS = {
  info: 0,
  boxA: 1,
  boxB: 1 + MAX_BOXES,
  boxC: 1 + MAX_BOXES * 2,
};

/** Segment texture: rows of outline segments, then rows of groups of them. */
export const SEG_W = 512;
export const SEG_ROWS = 16;
export const GROUP_ROWS = 4;
