// Single-pass, scene-independent SDR grading. Mathematical references and limitations:
// docs/color-pipeline.md. No Adobe code or fitted Lightroom outputs.
export const gradingFragment = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform float exposure,contrast,highlights,whites,blacks,vibrance,saturation;
uniform mat3 whiteBalance;
uniform float curve[5], curveSlope[5], tones[5], toneSlope[5];
uniform vec3 mixer[8];
uniform bool colorActive, curveActive, toneActive;
uniform float divider;
uniform int mode;
in vec2 uv;
out vec4 color;
vec3 decode(vec3 x){return mix(x/12.92,pow(max((x+.055)/1.055,vec3(0.)),vec3(2.4)),step(vec3(.04045),x));}
vec3 encode(vec3 x){return mix(x*12.92,1.055*pow(max(x,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),x));}
float lum(vec3 c){return dot(c,vec3(.2126729,.7151522,.0721750));}
float spline(float x, float y[5], float m[5]){
 if(x<0.)return y[0]+x*m[0];
 if(x>1.)return y[4]+(x-1.)*m[4];
 int i=min(int(floor(x*4.)),3);float t=x*4.-float(i),t2=t*t,t3=t2*t;
 return (2.*t3-3.*t2+1.)*y[i]+(t3-2.*t2+t)*m[i]*.25+(-2.*t3+3.*t2)*y[i+1]+(t3-t2)*m[i+1]*.25;
}
float tonal(float p){
 // Endpoint-preserving, monotonic contrast; extended slope retains exposure headroom.
 float k=exp2(contrast*.8);
 if(p>1.)p=1.+(p-1.)/k;
 else {float t=2.*p-1.;p=.5+.5*t*k/(1.+(k-1.)*abs(t));}
 if(p>1. && highlights<0.){
   float room=1.-tones[4];
   p=tones[4]+room*(1.-exp(-(p-1.)*toneSlope[4]/room));
 }else p=spline(p,tones,toneSlope);
 // Black point and white clipping are deliberately distinct from detail recovery.
 p+=blacks*.08*pow(1.-clamp(p,0.,1.),3.);
 p*=exp2(whites*.4*pow(clamp(p,0.,1.),3.));
 return p;
}
// Oklab matrices from Björn Ottosson's published definition (MIT).
vec3 toLab(vec3 c){
 vec3 lms=vec3(dot(c,vec3(.4122214708,.5363325363,.0514459929)),dot(c,vec3(.2119034982,.6806995451,.1073969566)),dot(c,vec3(.0883024619,.2817188376,.6299787005)));
 lms=sign(lms)*pow(abs(lms),vec3(1./3.));
 return vec3(dot(lms,vec3(.2104542553,.7936177850,-.0040720468)),dot(lms,vec3(1.9779984951,-2.4285922050,.4505937099)),dot(lms,vec3(.0259040371,.7827717662,-.8086757660)));
}
vec3 fromLab(vec3 c){
 vec3 lms=vec3(c.x+.3963377774*c.y+.2158037573*c.z,c.x-.1055613458*c.y-.0638541728*c.z,c.x-.0894841775*c.y-1.2914855480*c.z);
 lms=lms*lms*lms;
 return vec3(dot(lms,vec3(4.0767416621,-3.3077115913,.2309699292)),dot(lms,vec3(-1.2684380046,2.6097574011,-.3413193965)),dot(lms,vec3(-.0041960863,-.7034186147,1.7076147010)));
}
bool inGamut(vec3 c){return min(c.r,min(c.g,c.b))>=-0.000001 && max(c.r,max(c.g,c.b))<=1.000001;}
vec3 gamutMap(vec3 lab){
 lab.x=clamp(lab.x,0.,1.);
 vec3 c=fromLab(lab);if(inGamut(c))return c;
 // Constant perceptual lightness/hue projection; no independent RGB clipping.
 float lo=0.,hi=1.;
 for(int i=0;i<12;i++){float mid=(lo+hi)*.5;if(inGamut(fromLab(vec3(lab.x,lab.yz*mid))))lo=mid;else hi=mid;}
 return fromLab(vec3(lab.x,lab.yz*lo));
}
vec3 hsv(vec3 c){
 vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-8)),d/(q.x+1e-8),q.x);
}
float hueDistance(float a,float b){float d=abs(a-b);return min(d,1.-d);}
vec3 adjustColor(vec3 c){
 vec3 lab=toLab(c), h=hsv(max(encode(c),vec3(0.)));
 float chroma=length(lab.yz), eligible=smoothstep(.002,.025,chroma);
 float centers[8]=float[8](0.,.0833333333,.1666666667,.3333333333,.5,.6666666667,.75,.9166666667);
 vec3 adj=vec3(0.);float total=0.;
 for(int i=0;i<8;i++){float w=exp(-2.*pow(hueDistance(h.x,centers[i])/.075,2.));adj+=mixer[i]*w;total+=w;}
 adj=adj/max(total,1e-8)*eligible;
 float angle=adj.x*.5235987756,ca=cos(angle),sa=sin(angle);
 lab.yz=vec2(ca*lab.y-sa*lab.z,sa*lab.y+ca*lab.z);
 // Lightness odds shift: both signs remain bounded and preserve hue/chroma before gamut mapping.
 float gain=exp2(adj.z);
 lab.x=lab.x*gain/max(1e-6,1.+lab.x*(gain-1.));
 // Hue-only skin proxy, not face/skin recognition; protection applies to positive vibrance.
 float skin=exp(-pow(hueDistance(h.x,.075)/.055,2.))*smoothstep(.05,.2,h.y);
 float vibranceGain=1.+vibrance*(1.-clamp(h.y,0.,1.))*(vibrance>0.?1.-.65*skin:1.);
 float factor=max(0.,1.+adj.y)*max(0.,1.+saturation)*max(0.,vibranceGain);
 if(factor>1. && chroma>1e-6 && lab.x>0. && lab.x<1.){
   // Roll off chroma increases toward available gamut headroom instead of flattening
   // all oversaturated inputs onto one boundary. At factor=1 the mapping is identity.
   vec2 direction=lab.yz/chroma;
   float lo=0.,hi=.5;
   for(int i=0;i<12;i++){float mid=(lo+hi)*.5;if(inGamut(fromLab(vec3(lab.x,direction*mid))))lo=mid;else hi=mid;}
   float room=max(0.,lo-chroma),increase=chroma*(factor-1.),knee=room*.5;
   if(increase>knee){float tail=room-knee;increase=knee+tail*(increase-knee)/max(1e-8,tail+increase-knee);}
   lab.yz=direction*(chroma+increase);
 }else lab.yz*=factor;
 return gamutMap(lab);
}
void main(){
 vec4 raw=texture(source,vec2(uv.x,1.-uv.y));
 if(mode==1 || (mode==2 && uv.x<divider)){color=raw;return;}
 vec3 c=whiteBalance*decode(raw.rgb)*exp2(exposure);
 if(toneActive){float y=max(lum(c),0.),p=encode(vec3(y)).r;float target=decode(vec3(tonal(p))).r;c=y>1e-8?c*(target/y):vec3(target);}
 if(curveActive){c=encode(c);c=vec3(spline(c.r,curve,curveSlope),spline(c.g,curve,curveSlope),spline(c.b,curve,curveSlope));c=decode(c);}
 if(colorActive)c=adjustColor(c);
 else if(!inGamut(c))c=gamutMap(toLab(c));
 color=vec4(clamp(encode(c),0.,1.),raw.a);
}`;
