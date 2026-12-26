// Draws the sky and the sparks on the graphics chip. Each returns null where that isn't possible, and the page
// falls back to drawing them itself.
(() => {
  const QUAD = `#version 300 es
in vec2 p;out vec2 q;uniform vec4 B;void main(){q=p;gl_Position=vec4(B.xy+p*B.zw,0.,1.);}`;
  const SKY = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D N,F;uniform vec2 S,G;uniform vec3 P[4],W;uniform vec4 A,D,C,R[4];uniform float E;out vec4 o;
float noise(vec2 v){vec2 i=floor(v),f=v-i;f=f*f*(3.-2.*f);ivec2 a=ivec2(i)&63,b=(a+1)&63;
return mix(mix(texelFetch(N,a,0).r,texelFetch(N,ivec2(b.x,a.y),0).r,f.x),mix(texelFetch(N,ivec2(a.x,b.y),0).r,texelFetch(N,b,0).r,f.x),f.y);}
vec3 ramp(float s){int k=s<.36?0:s<.74?1:2;float a=k==0?0.:k==1?.36:.74,b=k==0?.36:k==1?.74:1.,p=(s-a)/(b-a);
vec3 z=mix(P[k],P[k+1],mix(p,p*p*(3.-2.*p),.5));return A.x>.5?mix(z,vec3(252.,250.,248.),.86-s*.36+A.y*.12):z*(1.-A.y*.62);}
void main(){
vec2 uv=vec2(gl_FragCoord.x,S.y-gl_FragCoord.y)/S;float ar=D.y,T=D.z,U=uv.x,V=uv.y;
vec2 d=texture(F,uv).rg/G*2.1;U+=d.x;V+=d.y;
for(int i=0;i<4;i++){vec4 r=R[i];if(r.w<=0.)continue;vec2 e=vec2(uv.x-r.x,uv.y/ar-r.y);float l=length(e)+1e-4,z=(l-r.z*.62)/.07,m=exp(-z*z)*.055*r.w*(1.-r.z/1.5);U+=e.x/l*m;V+=e.y/l*m*ar;}
vec2 x=vec2((C.x-.5)*.22,(C.y-.4)*.16);
float w=noise(vec2(U*1.7*ar-T*1.4+x.x,V*1.9+T*2.))-.5;
float n=noise(vec2((U+x.x)*1.9*ar+T*3.+w*1.7,(V+x.y)*3.4-T+w*2.1))*.66+noise(vec2((U+x.x*2.)*4.2*ar-T*2.-w*1.6,(V+x.y)*6.5+T*2.+w))*.34;
vec2 l=uv-C.xy;float s=V/A.z*.98+(n-.5)*A.w+exp(-(l.x*l.x*ar*ar+l.y*l.y)/.05)*C.z,over=s-1.02;
s=clamp(s,0.,1.);if(over>0.)s=max(.34,1.-over*1.5);float h=D.x-.12;if(s>h){float z=s-h;s=h+z/(1.+z/.12);}
vec3 c=ramp(s);
if(D.w>0.){vec2 e=vec2((U-E)*ar,V-C.w);float q=D.w*D.w,z=exp(-dot(e,e)/q)*(A.x>.5?.75:.62),y=exp(-(e.x*e.x*.12+e.y*e.y*2.2)/q)*.26;c=mix(c,W,z+y*(1.-z));}
c+=(fract(sin(dot(gl_FragCoord.xy+fract(T*977.)*61.,vec2(12.9898,78.233)))*43758.5453)-.5)*3.;
o=vec4(c/255.,1.);}`;
  const DOT = `#version 300 es
in vec3 a;uniform vec2 S;uniform vec3 K;uniform vec3 C[6];out vec4 v;
void main(){int h=int(a.z)&7;float f=a.z>7.5?1.:0.;float s=K.x*(f>.5?1.15:.85);vec2 p=(a.xy+s*.5)/S*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);
gl_PointSize=s*K.y;float t=K.z*(h==3?.55:.92)*(f>.5?1.:.42);v=vec4(C[h]*t,t);}`;
  const FILL = `#version 300 es
precision mediump float;in vec4 v;out vec4 o;void main(){o=v;}`;
  const GLOW = `#version 300 es
precision mediump float;in vec2 q;uniform vec4 I;uniform float M;out vec4 o;void main(){float a=M>.5?max(0.,1.-length(q))*I.a:I.a;o=vec4(I.rgb*a,a);}`;

  const open = (cv, o) => cv.getContext('webgl2', Object.assign({ antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true }, o));
  const program = (g, vs, fs) => {
    const p = g.createProgram(); [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]].forEach(([t, s]) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); g.attachShader(p, x); });
    g.bindAttribLocation(p, 0, vs === DOT ? 'a' : 'p'); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) { if (g.isContextLost()) return { p, u: {} }; throw new Error(g.getProgramInfoLog(p) || 'shader'); }
    const u = {}; for (let i = 0, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i < n; i++) { const k = g.getActiveUniform(p, i).name; u[k.replace('[0]', '')] = g.getUniformLocation(p, k); } return { p, u };
  };
  // A canvas that has been given to the graphics chip can't be drawn on by hand afterwards, so try a spare one first.
  let ok = null;
  const able = () => {
    if (ok != null) return ok; ok = false;
    try { const g = open(document.createElement('canvas')); if (g) { program(g, QUAD, SKY); program(g, DOT, FILL); program(g, QUAD, GLOW); ok = true; const x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } } catch (e) { console.warn('[longhand] drawing without the graphics chip:', e.message); }
    return ok;
  };
  const make = (cv, o, init, back) => {
    if (!able()) return null; const g = open(cv, o); if (!g) return null; const me = { g, lost: false }; init(me);
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); me.lost = true; }); cv.addEventListener('webglcontextrestored', () => { me.lost = false; init(me); back(); });
    return me;
  };
  const quad = g => { const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW); return b; };
  const tex = (g, unit, filter, wrap) => { const t = g.createTexture(); g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(g.TEXTURE_2D, t); [[g.TEXTURE_MIN_FILTER, filter], [g.TEXTURE_MAG_FILTER, filter], [g.TEXTURE_WRAP_S, wrap], [g.TEXTURE_WRAP_T, wrap]].forEach(a => g.texParameteri(g.TEXTURE_2D, a[0], a[1])); return t; };

  window.GPU = {
    sky(cv, noise, back) {
      const me = make(cv, { alpha: false }, m => {
        const g = m.g; m.k = program(g, QUAD, SKY); g.useProgram(m.k.p); quad(g); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1); tex(g, 0, g.NEAREST, g.REPEAT); g.texImage2D(g.TEXTURE_2D, 0, g.R8, 64, 64, 0, g.RED, g.UNSIGNED_BYTE, Uint8Array.from(noise, v => v * 255));
        tex(g, 1, g.LINEAR, g.CLAMP_TO_EDGE); m.fw = 0; g.uniform1i(m.k.u.N, 0); g.uniform1i(m.k.u.F, 1); g.uniform4f(m.k.u.B, 0, 0, 1, 1);
      }, back);
      if (!me) return null;
      me.flow = (d, w, h) => { const g = me.g; if (me.lost) return; if (me.fw !== w || me.fh !== h) { g.texImage2D(g.TEXTURE_2D, 0, g.RG16F, w, h, 0, g.RG, g.FLOAT, d); me.fw = w; me.fh = h; } else g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, w, h, g.RG, g.FLOAT, d); };
      me.draw = o => {
        const g = me.g, u = me.k.u; if (me.lost) return; g.viewport(0, 0, cv.width, cv.height); g.uniform2f(u.S, cv.width, cv.height); g.uniform2f(u.G, o.gw, o.gh); g.uniform3fv(u.P, o.pal); g.uniform3fv(u.W, o.warm);
        g.uniform4f(u.A, o.light ? 1 : 0, o.dim, o.hz, o.amp); g.uniform4f(u.D, o.mx, o.ar, o.T, o.sr); g.uniform4f(u.C, o.lx, o.ly, o.lp, o.sy); g.uniform1f(u.E, o.sx); g.uniform4fv(u.R, o.rp); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      };
      return me;
    },
    sparks(cv, max, back) {
      const D = new Float32Array(max * 3), hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
      const me = make(cv, { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true }, m => {
        const g = m.g; m.dot = program(g, DOT, FILL); m.glow = program(g, QUAD, GLOW); m.q = quad(g); m.b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, m.b); g.bufferData(g.ARRAY_BUFFER, D.byteLength, g.DYNAMIC_DRAW); g.enableVertexAttribArray(0); g.enable(g.BLEND);
      }, back);
      if (!me) return null;
      me.clear = () => { const g = me.g; g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); };
      me.draw = (P, colors, size, halo) => {
        const g = me.g, n = P.n, u = me.glow.u, fade = P.fade || 0.34, A = P.A * fade / 0.34; if (me.lost) return; g.viewport(0, 0, cv.width, cv.height);
        g.useProgram(me.glow.p); g.bindBuffer(g.ARRAY_BUFFER, me.q); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
        g.blendFunc(g.ZERO, g.ONE_MINUS_SRC_ALPHA); g.uniform4f(u.B, 0, 0, 1, 1); g.uniform4f(u.I, 0, 0, 0, fade); g.uniform1f(u.M, 0); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        g.blendFunc(g.ONE, P.light ? g.ONE_MINUS_SRC_ALPHA : g.ONE);
        if (halo) { g.uniform4f(u.B, P.cx / P.w * 2 - 1, 1 - P.cy / P.h * 2, halo.r / P.w * 2, halo.r / P.h * 2); g.uniform4f(u.I, halo.c[0] / 255, halo.c[1] / 255, halo.c[2] / 255, 0.2 * A); g.uniform1f(u.M, 1); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); }
        for (let i = 0, k = 0; i < n; i++) { D[k++] = P.x[i]; D[k++] = P.y[i]; D[k++] = P.heat[i] + (P.z[i] >= 0 ? 8 : 0); }
        if (me.ck !== colors) { me.ck = colors; me.cv = new Float32Array(colors.flatMap(hex)); }
        g.useProgram(me.dot.p); g.bindBuffer(g.ARRAY_BUFFER, me.b); g.bufferSubData(g.ARRAY_BUFFER, 0, D, 0, n * 3); g.vertexAttribPointer(0, 3, g.FLOAT, false, 0, 0);
        g.uniform2f(me.dot.u.S, P.w, P.h); g.uniform3f(me.dot.u.K, size, P.d, A); g.uniform3fv(me.dot.u.C, me.cv); g.drawArrays(g.POINTS, 0, n);
      };
      return me;
    }
  };
})();
