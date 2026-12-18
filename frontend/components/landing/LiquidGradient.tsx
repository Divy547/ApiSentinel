"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";

// Layers of smooth noise pushed through each other (domain warping), lit like a fluid.
// r: size, t: time, d: disturbance 0-1, k: 1 in the light theme. a, b, c: the petrol range
// from deep to pale. w: apricot. e: the red that apricot turns to during an outage.
const FRAGMENT = `precision highp float;
uniform vec2 r;
uniform float t,d,k;
uniform vec3 a,b,c,w,e;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float f(vec2 p){return n(p)*.62+n(p*1.93+7.1)*.27+n(p*3.7+3.3)*.11;}
vec3 fld(vec2 p){float s=1.1+d*.9;vec2 q=vec2(f(p*.9+vec2(0,t*.06)),f(p*.9+vec2(5.2,1.3-t*.05)));
 vec2 m=vec2(f(p*s+2.1*q+vec2(1.7,9.2)+t*.045),f(p*s+2.1*q+vec2(8.3,2.8)-t*.04));return vec3(f(p+2.6*m),m);}
void main(){vec2 u=gl_FragCoord.xy/r;vec2 p=(gl_FragCoord.xy-.5*r)/r.y*1.5;
 vec2 o=vec2(.35*r.x/r.y,0.);float l=length(p-o);p+=normalize(p-o+.001)*sin(l*13.-t*5.)*exp(-l*1.5)*d*.075;
 vec3 v=fld(p);float E=.012;float gx=fld(p+vec2(E,0)).x-v.x,gy=fld(p+vec2(0,E)).x-v.x;
 vec3 N=normalize(vec3(-gx,-gy,E*.55));float sp=pow(max(dot(N,normalize(vec3(-.45,.75,.6))),0.),9.);
 vec3 C=mix(a,b,smoothstep(.28,.62,v.x));C=mix(C,c,smoothstep(.48,.78,v.y)*.75);
 float ap=smoothstep(.5,.74,v.z)*smoothstep(.1,.95,u.x*.75+u.y*.45);C=mix(C,mix(w,e,d*.55),ap*.82);
 C+=sp*mix(.2,.14,k)*mix(vec3(.75,.95,1.),w,ap);C*=1.-(1.-max(dot(N,vec3(0,0,1)),0.))*mix(.34,.1,k);
 C=mix(C,a,smoothstep(.72,.12,u.x)*.62);C=mix(C,a,smoothstep(.22,0.,u.y)*.9);
 C+=(h(gl_FragCoord.xy)-.5)/200.;gl_FragColor=vec4(C,1);}`;

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}";

type Rgb = readonly [number, number, number];
type Palette = Record<"a" | "b" | "c" | "w" | "e", Rgb> & { k: number };
const PALETTE: Record<"dark" | "light", Palette> = {
  dark: { a: [7, 39, 44], b: [16, 88, 98], c: [128, 198, 212], w: [255, 178, 133], e: [255, 93, 93], k: 0 },
  light: { a: [242, 247, 247], b: [158, 210, 218], c: [245, 252, 252], w: [255, 178, 133], e: [240, 98, 88], k: 1 },
};
const COLORS = ["a", "b", "c", "w", "e"] as const;

const MAX_WIDTH = 900; // drawn small and stretched: the shapes are soft, so nobody sees it
const STILL_AT = 24; // a good-looking moment, used for the first frame and for reduced motion

function build(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/**
 * The moving background of the landing page. `level` 0 is calm, 1 is an outage. Without WebGL the
 * CSS gradient behind it stays. It rests while off screen or in a hidden tab, and stands still for
 * people who ask for less motion.
 */
export function LiquidGradient({ level }: { level: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dark = useTheme().resolvedTheme === "dark";
  const want = useRef({ dark, level, wake: () => {} });

  useEffect(() => {
    want.current.dark = dark;
    want.current.level = level;
    want.current.wake();
  }, [dark, level]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", { antialias: false, powerPreference: "low-power" });
    if (!canvas || !gl) return;
    const program = build(gl);
    if (!program) return;
    const state = want.current;

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = { r: at("r"), t: at("t"), d: at("d"), k: at("k") };
    const colors = COLORS.map((name) => [name, at(name)] as const);

    const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
    let time = STILL_AT;
    let last = 0;
    let disturbance = 0;
    let frame = 0;
    let onScreen = true;

    const paint = () => {
      const palette = PALETTE[state.dark ? "dark" : "light"];
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.r, canvas.width, canvas.height);
      gl.uniform1f(uniforms.t, time);
      gl.uniform1f(uniforms.d, disturbance);
      gl.uniform1f(uniforms.k, palette.k);
      for (const [name, location] of colors) gl.uniform3fv(location, palette[name].map((v) => v / 255));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const wake = () => {
      if (lessMotion.matches) {
        disturbance = 0;
        paint();
      } else if (!frame && onScreen && !document.hidden) frame = requestAnimationFrame(run);
    };
    const run = (now: number) => {
      frame = 0;
      const seconds = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      disturbance += (state.level - disturbance) * Math.min(1, seconds * 1.7);
      time += seconds * (1 + disturbance * 2.4);
      paint();
      wake();
    };
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width) return;
      const scale = Math.min(0.6, MAX_WIDTH / width);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      paint();
      wake();
    };

    state.wake = wake;
    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const views = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      wake();
    });
    views.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    lessMotion.addEventListener("change", wake);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      views.disconnect();
      document.removeEventListener("visibilitychange", wake);
      lessMotion.removeEventListener("change", wake);
      state.wake = () => {};
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />;
}
