import { gradingFragment } from './grading-shader';
import { curveSlopes, tonalKnots, whiteBalanceMatrix } from './color-math';
import type { Settings } from './settings';

const vertex = `#version 300 es
in vec2 position;
out vec2 uv;
void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}`;
const fragment = gradingFragment;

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
    // Deterministic quantization: avoid implementation-dependent WebGL dithering.
    gl.disable(gl.DITHER);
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
    gl.uniform1fv(
      this.uniform('curveSlope[0]'),
      new Float32Array(curveSlopes(s.curve.map((p) => p.y))),
    );
    const tones = tonalKnots(s.highlights, s.shadows);
    gl.uniform1fv(this.uniform('tones[0]'), new Float32Array(tones));
    gl.uniform1fv(this.uniform('toneSlope[0]'), new Float32Array(curveSlopes(tones)));
    gl.uniformMatrix3fv(
      this.uniform('whiteBalance'),
      false,
      new Float32Array(whiteBalanceMatrix(s.temperature, s.tint)),
    );
    gl.uniform1i(
      this.uniform('toneActive'),
      Number(!!(s.contrast || s.highlights || s.shadows || s.whites || s.blacks)),
    );
    gl.uniform1i(this.uniform('curveActive'), Number(s.curve.some((p, i) => p.y !== i / 4)));
    gl.uniform1i(
      this.uniform('colorActive'),
      Number(
        !!(s.vibrance || s.saturation || s.mixer.some((m) => m.hue || m.saturation || m.luminance)),
      ),
    );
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
