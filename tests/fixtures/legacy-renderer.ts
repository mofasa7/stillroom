import type { Settings } from '../../src/engine/settings';

const vertex = `#version 300 es
in vec2 position;
out vec2 uv;
void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform float exposure,contrast,highlights,shadows,whites,blacks,temperature,tint,vibrance,saturation;
uniform float curve[5];
uniform vec3 mixer[8];
uniform float divider;
uniform int mode;
in vec2 uv;
out vec4 color;
vec3 decode(vec3 x){return mix(x/12.92,pow((x+.055)/1.055,vec3(2.4)),step(vec3(.04045),x));}
vec3 encode(vec3 x){x=max(x,vec3(0.));return mix(x*12.92,1.055*pow(x,vec3(1./2.4))-.055,step(vec3(.0031308),x));}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
vec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-8)),d/(q.x+1e-8),q.x);}
vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(0.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
float distanceHue(float a,float b){float d=abs(a-b);return min(d,1.-d);}
float tone(float v){float x=clamp(v,0.,1.)*4.;int i=min(int(floor(x)),3);float t=x-float(i);return mix(curve[i],curve[i+1],t)+(v-clamp(v,0.,1.));}
void main(){
 vec4 raw=texture(source,vec2(uv.x,1.-uv.y));
 if(mode==1 || (mode==2 && uv.x<divider)){color=raw;return;}
 vec3 c=decode(raw.rgb)*exp2(exposure);
 // Relative white balance in linear RGB; luminance-normalized channel gains.
 vec3 gain=exp(vec3(.24*temperature-.08*tint,.12*tint,-.24*temperature-.08*tint));
 c*=gain/lum(gain);
 float l=lum(c);float p=max(encode(vec3(l)).r,0.);
 float hi=smoothstep(.35,1.,p);float sh=1.-smoothstep(.0,.65,p);
 float tonal=highlights*hi*.75+shadows*sh*.75;
 c*=exp2(tonal);l=lum(c);
 // A luminance-only contrast pivot avoids independent channel clipping.
 float nl=.18*pow(max(l/.18,1e-8),exp2(contrast*.75));
 c*=l>1e-8 ? nl/l : 1.;
 c=encode(c);float y=lum(c);
 // Endpoints: whites work near the top; blacks have a smooth, limited toe.
 float delta=whites*.22*smoothstep(.45,1.,y)+blacks*.12*pow(1.-clamp(y,0.,1.),3.);
 c+=vec3(delta);
 c=vec3(tone(c.r),tone(c.g),tone(c.b));
 // Gentle gamut compression toward equal-luminance gray, only when outside SDR.
 float low=min(c.r,min(c.g,c.b));if(low<0.)c-=vec3(low);
 vec3 h=rgb2hsv(c);float originalHue=h.x;
 float centers[8]=float[8](0.,.083333,.166667,.333333,.5,.666667,.75,.916667);
 vec3 adj=vec3(0.);float total=0.;
 for(int i=0;i<8;i++){float w=exp(-pow(distanceHue(originalHue,centers[i])/.075,2.)*2.);adj+=mixer[i]*w;total+=w;}
 adj/=max(total,1e-6);float chroma=smoothstep(.02,.15,h.y);
 h.x=fract(h.x+adj.x*.12*chroma);
 h.y=clamp(h.y*(1.+adj.y),0.,1.);
 h.z*=exp2(adj.z*.65*chroma);
 float skin=exp(-pow(distanceHue(originalHue,.075)/.055,2.))*smoothstep(.1,.3,h.y);
 h.y=clamp(h.y*(1.+vibrance*(1.-h.y)*(.9-.55*skin))*(1.+saturation),0.,1.);
 c=hsv2rgb(h);
 // Single output clamp; highp floating-point values throughout this pass.
 color=vec4(clamp(c,0.,1.),raw.a);
}`;

export class GradingRenderer {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private texture: WebGLTexture;
  private buffer: WebGLBuffer;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl)
      throw new Error(
        'WebGL2 is unavailable. Enable hardware acceleration or use current Chrome or Edge.',
      );
    this.gl = gl;
    const compile = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(s) || 'Shader compilation failed');
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, vertex),
      fs = compile(gl.FRAGMENT_SHADER, fragment);
    this.program = gl.createProgram()!;
    gl.attachShader(this.program, vs);
    gl.attachShader(this.program, fs);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(this.program) || 'Shader linking failed');
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.useProgram(this.program);
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const p = gl.getAttribLocation(this.program, 'position');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
  private uniform(name: string) {
    if (!this.uniforms.has(name))
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    return this.uniforms.get(name)!;
  }
  render(
    source: TexImageSource,
    width: number,
    height: number,
    s: Settings,
    mode = 0,
    divider = 0.5,
  ) {
    const gl = this.gl;
    if (gl.isContextLost())
      throw new Error('The GPU context was lost. Reload the page and reimport your source.');
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (width > max || height > max)
      throw new Error(
        `This GPU supports images up to ${max}px per side. Select a smaller export resolution.`,
      );
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    for (const [key, value] of Object.entries(s))
      if (typeof value === 'number')
        gl.uniform1f(this.uniform(key), key === 'exposure' ? value : value / 100);
    gl.uniform1fv(this.uniform('curve[0]'), new Float32Array(s.curve.map((p) => p.y)));
    gl.uniform3fv(
      this.uniform('mixer[0]'),
      new Float32Array(
        s.mixer.flatMap((m) => [m.hue / 100, m.saturation / 100, m.luminance / 100]),
      ),
    );
    gl.uniform1i(this.uniform('mode'), mode);
    gl.uniform1f(this.uniform('divider'), divider);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.texture);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

