export const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`

/**
 * The creature is a signed distance field: a body of ink, a puddle, a hat and two eyes.
 * Everything outside of it stays transparent, so page text shows behind.
 */
export const FRAGMENT = `#version 300 es
precision highp float;

out vec4 color;
uniform vec2 size;
uniform float time;
/** 0 stands, 1 is a puddle with a hat in it. */
uniform float melted;
/** 0 shut, 1 open. */
uniform float eyelids;
/** 1 pulls the hat over the eyes. */
uniform float hidden;
/** Where it looks, from -1 to 1 on both axes. */
uniform vec2 gaze;

const float INK = 0.0, FELT = 1.0, BAND = 2.0, EYE = 3.0, NOTHING = -1.0;
const float FLOOR = -1.24;
const vec3 EYE_CENTER = vec3(0.33, 0.08, 0.86);
const float TAU = 6.2831853;

mat2 turn(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, -s, s, c);
}

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 o = vec2(0.0, 1.0);
  vec4 near = vec4(hash(i), hash(i + o.yxx), hash(i + o.xyx), hash(i + o.yyx));
  vec4 far = vec4(hash(i + o.xxy), hash(i + o.yxy), hash(i + o.xyy), hash(i + o.yyy));
  vec4 slice = mix(near, far, f.z);
  vec2 row = mix(slice.xy, slice.zw, f.y);
  return mix(row.x, row.y, f.x);
}

float blend(float a, float b, float reach) {
  float h = max(reach - abs(a - b), 0.0) / reach;
  return min(a, b) - h * h * h * reach / 6.0;
}

float ellipsoid(vec3 p, vec3 radii) {
  float a = length(p / radii);
  return a * (a - 1.0) / length(p / (radii * radii));
}

float limb(vec3 p, vec3 from, vec3 to, float radius) {
  vec3 along = to - from;
  return length(p - from - along * clamp(dot(p - from, along) / dot(along, along), 0.0, 1.0)) - radius;
}

/** Distances to the felt and to the band around it. */
vec2 hat(vec3 p) {
  p.y -= mix(0.62 - 0.60 * hidden, -1.0, melted);
  p.x -= 0.5 * melted;
  p.z -= 0.12 * hidden;
  p.xy *= turn(mix(-0.13 + 0.20 * hidden, 0.22, melted));
  p.yz *= turn(-0.12 - 0.20 * hidden);

  float curl = p.y - 0.10 * p.x * p.x + 0.05 * p.z * p.z;
  float brim = length(vec2(max(length(p.xz * vec2(0.92, 1.0)) - 1.36, 0.0), curl)) - 0.042;

  float side = length(p.xz * vec2(0.95, 1.06)) - (0.86 - 0.16 * clamp(p.y / 0.8, 0.0, 1.0));
  float pinch = 0.20 * exp(-pow(p.x * 3.2, 2.0)) * smoothstep(1.0, -0.6, p.z);
  float crown = -blend(-side, -(abs(p.y - 0.36) - 0.42 + pinch), 0.34) * 0.8 - 0.07;

  float band = max(abs(p.y - 0.17) - 0.095, abs(side - 0.085) - 0.018) - 0.008;
  return vec2(blend(brim, crown, 0.10), band);
}

float puddle(vec3 p) {
  vec2 flat_ = p.xz * vec2(0.76, 1.0);
  float angle = atan(flat_.y, flat_.x);
  float shore = mix(1.46, 1.82, melted)
    + 0.05 * sin(angle * 2.0 + 0.9)
    + 0.05 * sin(angle * 5.0 + time * 0.35)
    + 0.03 * sin(angle * 8.0 - time * 0.5);
  return length(vec2(max(length(flat_) - shore, 0.0), p.y - FLOOR)) - 0.085;
}

float ink(vec3 p) {
  float ripple = 0.030 * sin(p.y * 3.0 + time * 1.1 + p.x * 2.0) + 0.021 * sin(p.x * 5.0 - time * 0.9 + p.z * 3.0);
  float body = ellipsoid(p - vec3(0.0, mix(-0.05 - 0.17 * hidden, -1.25, melted), 0.0), mix(vec3(1.02, 1.02 - 0.17 * hidden, 0.96), vec3(1.5, 0.12, 1.4), melted));
#ifdef LOGO
  return body + ripple;
#endif
  float d = blend(body, puddle(p), 0.62);

  if (melted < 0.99) {
    float shrink = 0.25 * melted;
    vec3 q = vec3(abs(p.x), p.yz);
    d = blend(d, limb(q, vec3(0.84, -0.52, 0.30), vec3(1.12, -0.97, 0.64), 0.15 - shrink), 0.34);
    d = blend(d, length(q - vec3(1.15, -1.03, 0.72)) - 0.215 + shrink, 0.16);
  }
  for (int i = 0; i < 4; i++) {
    float n = float(i), angle = time * (0.25 + 0.06 * n) + n * 1.9;
    vec3 drop = vec3(cos(angle) * (1.50 + 0.08 * n), 0.75 * sin(time * 0.4 + n * 2.3) - 0.2, sin(angle) * 1.1 - 0.5);
    d = blend(d, length(p - drop) - 0.075 - 0.03 * sin(n * 5.0), 0.32);
  }
  return max(d + ripple * smoothstep(-1.1, -0.6, p.y), FLOOR - p.y);
}

/** Distance and material. */
vec2 scene(vec3 p) {
  vec2 nearest = vec2(ink(p), INK);
  vec2 h = hat(p);
  if (h.x < nearest.x) nearest = vec2(h.x, FELT);
  if (h.y < nearest.x) nearest = vec2(h.y, BAND);
  if (melted < 0.6) {
    vec3 q = vec3(abs(p.x), p.y + 1.3 * melted + 0.12 * hidden, p.z + 0.4 * hidden) - EYE_CENTER;
    float eye = ellipsoid(q, vec3(0.205, 0.29 * eyelids + 0.004, 0.13));
    if (eye < nearest.x) nearest = vec2(eye, EYE);
  }
  return nearest;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0025, -0.0025);
  return normalize(e.xyy * scene(p + e.xyy).x + e.yyx * scene(p + e.yyx).x + e.yxy * scene(p + e.yxy).x + e.xxx * scene(p + e.xxx).x);
}

float lamp(vec2 at, vec2 half_, float softness) {
  vec2 d = abs(at) - half_;
  return 1.0 - smoothstep(0.0, softness, max(d.x, d.y));
}

/** A dark studio: a blue softbox on the left, a thin white strip and a pink one on the right, a white one above. */
vec3 studio(vec3 d) {
  float around = atan(d.x, d.z), up = asin(clamp(d.y, -1.0, 1.0));
  return vec3(0.40, 0.46, 1.0) * 2.6 * lamp(vec2(around + 1.35, up - 0.25), vec2(0.34, 0.75), 0.28)
    + 3.2 * lamp(vec2(around - 1.15, up - 0.35), vec2(0.10, 0.85), 0.10)
    + vec3(1.0, 0.56, 0.68) * 1.7 * lamp(vec2(around - 2.1, up - 0.1), vec2(0.35, 0.6), 0.35)
    + 2.4 * step(0.0, d.y) * lamp(vec2(d.x * 1.1 + 0.1, d.z - 0.35), vec2(0.42, 0.16), 0.10)
    + vec3(0.25, 0.3, 0.9) * 0.3 * smoothstep(-0.1, -0.9, d.y);
}

/** The colours of a thin film of ink, kept between blue and pink. */
vec3 film(vec3 p, float facing) {
  float thickness = noise(p * 1.6 + vec3(0.0, time * 0.12, 0.0)) * 1.4 + p.y * 0.35;
  vec3 tint = mix(vec3(0.10, 0.13, 1.0), vec3(0.98, 0.42, 0.66), smoothstep(0.35, 1.0, 0.5 + 0.5 * sin(TAU * (thickness + facing * 1.15))));
  return mix(tint, vec3(0.30, 0.78, 1.0), 0.55 * smoothstep(0.55, 1.0, 0.5 + 0.5 * sin(TAU * (thickness * 0.6 + facing * 0.8) + 1.7)));
}

/** What the puddle mirrors: the creature itself, or the studio. */
vec3 mirrored(vec3 p, vec3 direction) {
  float t = 0.06;
  for (int i = 0; i < 34 && t < 3.5; i++) {
    vec2 hit = scene(p + direction * t);
    if (hit.x < 0.006) {
      if (hit.y == BAND) return vec3(0.8, 0.40, 0.48);
      if (hit.y == EYE) return vec3(0.85);
      vec3 n = normalAt(p + direction * t);
      return studio(reflect(direction, n)) * 0.45 + vec3(0.05, 0.07, 0.35) * pow(1.0 - max(dot(n, -direction), 0.0), 2.0);
    }
    t += hit.x * 0.95;
  }
  return studio(direction) * 0.8;
}

vec3 eyeColor(vec3 p, vec3 n) {
  vec2 q = p.xy - vec2(sign(p.x) * EYE_CENTER.x, EYE_CENTER.y - 0.12 * hidden) - gaze * vec2(0.085, 0.10);
  q.y /= 1.25;
  float light = 0.80 + 0.20 * max(dot(n, normalize(vec3(-0.4, 0.7, 0.6))), 0.0);
  vec3 c = mix(vec3(1.15 * light), vec3(0.01), smoothstep(0.108, 0.098, length(q)));
  c += smoothstep(0.036, 0.026, length(q - vec2(-0.035, 0.045)));
  return c * (1.0 - 0.55 * smoothstep(0.08, 0.30, p.y - EYE_CENTER.y));
}

void main() {
  vec2 uv = ((gl_FragCoord.xy - 0.5 * size) / size.y - vec2(0.0, 0.10)) / 1.10;
  vec3 eye = vec3(0.0, 0.15, 6.2), ray = normalize(vec3(uv * 1.02, -1.45));
  ray.yz *= turn(0.055);
  eye.xz *= turn(gaze.x * 0.28);
  ray.xz *= turn(gaze.x * 0.28);
  eye.yz *= turn(gaze.y * 0.06);
  ray.yz *= turn(gaze.y * 0.06);

  float t = 3.2, material = NOTHING, closest = 1e3;
  for (int i = 0; i < 110 && t < 10.0; i++) {
    vec2 hit = scene(eye + ray * t);
    if (hit.x < 0.0012 * t) {
      material = hit.y;
      break;
    }
    closest = min(closest, hit.x / t);
    t += hit.x * 0.82;
  }
  if (material == NOTHING) {
    float edge = 1.0 - smoothstep(0.0, 1.1 / size.y, closest);
    color = vec4(vec3(0.02, 0.025, 0.08) * edge, edge);
    return;
  }

  vec3 p = eye + ray * t, n = normalAt(p), bounce = reflect(ray, n);
  float facing = max(dot(n, -ray), 0.0), rim = 1.0 - facing;
  float crevice = 0.35 + 0.65 * clamp(scene(p + n * 0.22).x / 0.22, 0.0, 1.0);
  vec3 c;

  if (material == EYE) {
    c = eyeColor(p, n) + studio(bounce) * 0.05;
  } else if (material == BAND) {
    c = vec3(0.96, 0.50, 0.60) * (0.5 + 0.55 * max(dot(n, normalize(vec3(-0.5, 0.6, 0.7))), 0.0)) * crevice + studio(bounce) * 0.04;
  } else {
    bool isFelt = material == FELT;
    float open = clamp(scene(p + bounce * 0.35).x / 0.3, 0.0, 1.0);
    float glance = 0.06 + 0.94 * pow(rim, 4.0);
    c = studio(bounce) * open * (isFelt ? mix(0.05, 0.5, glance) : mix(0.30, 1.0, glance));
    c += film(p, facing) * pow(rim, 2.3) * (isFelt ? 0.66 : 0.95) * (0.2 + 0.8 * open);
    c *= crevice;

    float pool = isFelt ? 0.0 : smoothstep(-1.04, -1.13, p.y) * smoothstep(0.6, 0.95, n.y);
    if (pool > 0.01) {
      vec3 waves = normalize(n + 0.05 * vec3(sin(p.x * 9.0 + time * 1.3 + p.z * 5.0), 0.0, cos(p.z * 11.0 - time + p.x * 4.0)));
      vec3 surface = mirrored(p + waves * 0.03, reflect(ray, waves)) * (0.30 + 0.70 * glance) + film(p, facing) * 0.035;
      c = mix(c, surface * mix(0.6, 1.0, crevice), pool);
    }
  }
  c = max(mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, 1.22) * 1.12, 0.0);
  color = vec4(pow(c / (1.0 + c * 0.3), vec3(0.5)), 1.0);
}`
