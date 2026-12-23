/* Frames: optical engine
   Copyright 2026 Singularitree. Licensed under the Apache License 2.0, see LICENSE and NOTICE.
   https://github.com/Singularytree/frames */
/* Optical engine, WebGL2.
   The photo becomes two layers (what you see / what is hidden behind it) with disparity.
   Every output pixel then fires rays through a physically sized iris into those layers,
   so defocused foregrounds dissolve and reveal what is behind them, as glass does. */
'use strict';
const VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;precision highp isampler2D;
`;
const LIN = `vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 enc(vec3 c){c=max(c,0.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
`;

/* 1 — snap network depth to the picture's own edges and pull a soft matte along them */
const F_EDGE =
  HEAD +
  LIN +
  `uniform sampler2D img,net;uniform vec2 size,nsize;uniform float dmax;uniform int r6;uniform float rs;layout(location=0)out vec4 o;layout(location=1)out vec4 oc;layout(location=2)out vec4 ob;
float nd(ivec2 q){return texelFetch(net,clamp(q,ivec2(0),ivec2(nsize)-1),0).r;}
float nb(vec2 p){return textureLod(net,p/nsize,0.).r;}
void main(){vec2 p=gl_FragCoord.xy;vec2 np=p/size*nsize;float d=nb(np);
 float lo=1e9,hi=-1e9;ivec2 c=ivec2(floor(np));
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){float v=nd(c+ivec2(x,y));lo=min(lo,v);hi=max(hi,v);}
 float rng=hi-lo,tau=.02*dmax+.03*hi;
 oc=vec4(0.);ob=vec4(0.);if(rng<tau){o=vec4(d,d,1.,0.);return;}
 vec2 s=size/nsize;vec3 cf=vec3(0.),cb=vec3(0.);float wf=0.,wb=0.,df=0.,db=0.,fr=0.,ft=0.,vb=0.;
 float mid=(lo+hi)*.5;
 for(int y=-r6;y<=r6;y++)for(int x=-r6;x<=r6;x++){vec2 e=vec2(x,y)*rs;float g=exp(-dot(e,e)*.38);
  vec2 q=p+e*s;float v=nb(np+e);vec3 k=lin(texelFetch(img,ivec2(clamp(q,vec2(0.),size-1.)),0).rgb);k=sqrt(k);
  float n=smoothstep(.72,.92,(v-lo)/rng),m=1.-smoothstep(.08,.28,(v-lo)/rng);
  cf+=k*n*g;wf+=n*g;df+=v*n*g;cb+=k*m*g;wb+=m*g;db+=v*m*g;vb+=dot(k,k)*m*g;
  float g2=exp(-dot(e,e)*1.1);fr+=step(mid,v)*g2;ft+=g2;}
 fr/=ft;
 float dn=wf>1e-4?df/wf:hi,dk=wb>1e-3?db/wb:lo;
 float a=smoothstep(.12,.88,fr);
 if(wf>1e-4&&wb>1e-3){cf/=wf;cb/=wb;vec3 t=cf-cb;float l=dot(t,t);
  vec3 k=sqrt(lin(texelFetch(img,ivec2(p),0).rgb));
  float ac=clamp((dot(k-cb,t)/max(l,1e-5)-.1)/.8,0.,1.);
  float conf=smoothstep(.01,.07,l)*(1.-smoothstep(.62,.97,abs(2.*fr-1.)));
  float hom=1.-smoothstep(.12,.32,max(vb/wb-dot(cb,cb),0.)/max(l,1e-5));
  conf=max(conf,smoothstep(.015,.06,l)*hom*smoothstep(.0002,.002,wf/(wf+wb)));
  a=mix(a,ac,conf);}
 a=a<.04?0.:a>.96?1.:a;ob=vec4(cb*cb,wb>1e-3?1.:0.);oc=vec4(cf*cf,wb>1e-3?1.-smoothstep(.0015,.02,max(vb/wb-dot(cb,cb),0.)):0.);
 /* a real step, not a ramp, sits on the outline */
 o=vec4(dn,dk,a,a==0.&&fr>.0025&&wf>1e-4?2.:1.);}`;

/* 1b — tidy: outlines are continuous. Colour-guided smoothing of coverage, layers agreed with the neighbours, lone points removed. */
const F_TIDY =
  HEAD +
  LIN +
  `uniform sampler2D img,edge;uniform ivec2 isize;uniform float st;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 e=texelFetch(edge,p,0);o=e;if(e.a<.5)return;
 vec3 k0=sqrt(lin(texelFetch(img,p,0).rgb));float mid=mix(e.g,e.r,.8),sa=0.,sw=0.,na=0.,nw=0.,dn=0.,wn=0.,df=0.,wf=0.,any_=0.,cl=0.;
 for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){vec2 v=vec2(x,y);float r2=dot(v,v);if(r2>11.)continue;ivec2 q=clamp(p+ivec2(round(v*st)),ivec2(0),isize-1);vec4 f=texelFetch(edge,q,0);
  float a=f.a<.5?step(mid,f.r):f.b,g=exp(-r2*.16);vec3 k=sqrt(lin(texelFetch(img,q,0).rgb))-k0;float w=g*exp(-dot(k,k)*90.);
  sa+=a*w;sw+=w;float h=exp(-r2*.35);na+=a*h;nw+=h;any_=max(any_,a*step(r2,9.5));cl=max(cl,a*step(r2,2.5));
  if(a>.5){dn+=(f.r)*g;wn+=g;}if(a<.5){/* the far side is whichever surface wears this pixel's colour, not the farthest thing in sight */float z=f.a<.5?f.r:f.g;if(z<e.r-.12*(e.r-e.g)){float u=g*(f.a<.5?1.:.3)*(exp(-dot(k,k)*60.)+.01);df+=z*u;wf+=u;}}}
 float a=mix(e.b,sa/sw,.8);na/=nw;
 if(na<.09)a=0.;else if(na>.93)a=1.;a=a<.05?0.:a>.95?1.:a;
 float nr=wn>0.?dn/wn:e.r,fa=wf>0.?df/wf:e.g;
 /* no real step here: the pixel is solid */
 if(nr-fa<.055*nr){float z=mix(fa,nr,a);o=vec4(z,z,1.,0.);return;}
 o=vec4(nr,fa,a,a==0.?(cl>.02?2.:3.):1.);}`;

/* 2 — seeds: clean far-side pixels that touch an outline */
/* Hair-thin parts the depth map lost: far pixels wearing the foreground's colour, rare among their neighbours, belong to the foreground. */
const F_CRUMB =
  HEAD +
  LIN +
  `uniform sampler2D img,edge,net;uniform ivec2 isize;uniform vec2 nsize;uniform float tau;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 e=texelFetch(edge,p,0);o=e;if(e.a==1.||(e.a<.5&&e.r<0.))return;float d=e.g,T=tau+.05*d;
 vec2 s=vec2(isize)/nsize;ivec2 c=ivec2(gl_FragCoord.xy/s),w=ivec2(ceil(14./s)),m=ivec2(nsize)-1;float hi=0.;
 for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++)hi=max(hi,texelFetch(net,clamp(c+ivec2(x,y)*w/3,ivec2(0),m),0).r);
 if(hi-d<T*1.4)return;
 vec3 cf=vec3(0.),cb=vec3(0.);float wf=0.,wb=0.,dn=0.,wd=0.;
 for(int y=-7;y<=7;y++)for(int x=-7;x<=7;x++){ivec2 q=p+ivec2(x,y)*2;if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,isize)))continue;vec4 f=texelFetch(edge,q,0);bool nr=f.a<.5?f.r>d+T:f.a==1.&&f.b>.6&&f.r>d+T,fr=f.a<.5&&abs(f.r-d)<T;if(!nr&&!fr)continue;
  vec3 k=sqrt(lin(texelFetch(img,q,0).rgb));if(nr){float g=exp(-float(x*x+y*y)*.05);cf+=k*g;wf+=g;dn+=f.r*g;}else{cb+=k;wb++;}}
 if(wf<.6||wb<8.)return;cf/=wf;cb/=wb;vec3 t=cf-cb;float l=dot(t,t);if(l<.03)return;
 vec3 k=sqrt(lin(texelFetch(img,p,0).rgb))-cb;float pr=dot(k,t)/l;vec3 z=k-t*pr;if(pr<.14||dot(z,z)>.16*l)return;
 float n=0.,b=0.,va=0.;for(int y=-7;y<=7;y++)for(int x=-7;x<=7;x++){ivec2 q=clamp(p+ivec2(x,y)*2,ivec2(0),isize-1);vec4 f=texelFetch(edge,q,0);if(!(f.a<.5&&abs(f.r-d)<T))continue;b++;vec3 v=sqrt(lin(texelFetch(img,q,0).rgb))-cb;if(dot(v,t)>.35*l)n++;else va+=dot(v,v);}
 if(n>.15*b+1.||va>b*min(.03*l,.004))return;o=vec4(dn/wf,d,clamp((pr-.06)/.7,0.,1.),1.);}`;
const F_SEED =
  HEAD +
  `uniform sampler2D edge;uniform ivec2 isize;out ivec2 o;
/* seeds stand just outside the collar, where the photo is free of any fringe */
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 e=texelFetch(edge,p,0);o=ivec2(-1);
 if(e.a>1.5){/* a gap so narrow that all of it is collar: its middle is the cleanest background there is */
  for(int y=-4;y<=4;y++)for(int x=-4;x<=4;x++){ivec2 q=clamp(p+ivec2(x,y),ivec2(0),isize-1);vec4 f=texelFetch(edge,q,0);if(f.a<.5&&abs(f.r-e.g)<abs(e.r-e.g)*.35)return;}
  o=p;return;}
 if(e.a>.5)return;
 for(int k=0;k<8;k++){ivec2 q=p+ivec2[8](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1),ivec2(1,1),ivec2(-1,1),ivec2(1,-1),ivec2(-1,-1))[k];if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,isize)))continue;vec4 f=texelFetch(edge,q,0);
  if(f.a>1.5&&abs(e.g-f.g)<abs(e.g-f.r)){o=p;return;}}}`;
const F_JFA =
  HEAD +
  `uniform sampler2D edge;uniform isampler2D seed;uniform ivec2 isize;uniform int st;uniform float tau;out ivec2 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 e=texelFetch(edge,p,0);float d=e.b>0.||e.a>1.5?e.r:e.g;
 float best=1e12;o=ivec2(-1);
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ivec2 q=p+ivec2(x,y)*st;if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,isize)))continue;
  ivec2 s=texelFetch(seed,q,0).xy;if(s.x<0)continue;
  vec4 es=texelFetch(edge,s,0);float ds=es.g;vec2 v=vec2(s-p);float l=dot(v,v);
  /* a seed from inside a gap is a last resort */
  if(es.a>1.5){l=sqrt(l)+26.;l*=l;}
  /* keep far seeds alive through any pixel, but prefer valid ones */
  if(ds>d-tau-.05*d)l+=1e8;if(l<best){best=l;o=s;}}}`;

/* 3 — rebuild what the foreground hides: reflect real background texture across the outline */
const F_BACK =
  HEAD +
  LIN +
  `uniform sampler2D img,edge;uniform isampler2D seed;uniform ivec2 isize;uniform float tau,maxr;uniform int nn;
layout(location=0)out vec4 o;layout(location=1)out vec4 od;
float fd(ivec2 q){vec4 e=texelFetch(edge,q,0);return e.b>0.||e.a>1.5?e.r:e.g;}
float h(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 e=texelFetch(edge,p,0);o=vec4(0.);od=vec4(-1.);
 if(e.b==0.&&e.a==1.){return;}
 float d=e.r;ivec2 s0=texelFetch(seed,p,0).xy;if(s0.x<0)return;
 if(texelFetch(edge,s0,0).g>d-tau-.05*d)return;
 float L=length(vec2(s0-p));if(L>maxr)return;
 vec3 c=vec3(0.);float w=0.,dd=0.;float rot=h(vec2(p))*6.283;
 for(int i=0;i<nn;i++){float r=sqrt((float(i)+.5)/20.)*(L*.55+.6),t=float(i)*2.39996+rot;
  ivec2 q=clamp(p+ivec2(round(vec2(cos(t),sin(t))*r)),ivec2(0),isize-1);if(i==0)q=p;
  ivec2 s=texelFetch(seed,q,0).xy;if(s.x<0)continue;float ds=texelFetch(edge,s,0).g;if(ds>d-tau-.05*d)continue;
  vec2 n=vec2(s-p);float ln=max(length(n),.001);
  for(int k=0;k<6;k++){float f=k==0?1.:k==1?.62:k==2?.34:k==3?.14:0.;
   ivec2 m=k==5?s:ivec2(round(vec2(s)+n*f+n/ln*1.5));if(any(lessThan(m,ivec2(0)))||any(greaterThanEqual(m,isize)))continue;
   vec4 em=texelFetch(edge,m,0);if(em.a>.5&&(em.b>0.||em.a>1.5)&&!(k>3&&em.a>(k>4?1.5:2.5)))continue;float dm=em.a>1.5?em.g:fd(m);
   if(abs(dm-ds)>tau+.12*ds&&k<4)continue;
   float g=exp(-2.*r*r/(L*L*.3+1.))/(1.+ln/(L+1.));
   c+=lin(texelFetch(img,m,0).rgb)*g;dd+=mix(ds,dm,.6)*g;w+=g;break;}}
 if(w<1e-5)return;o=vec4(c/w,1.);od=vec4(dd/w,L,0.,0.);}`;

/* 3b — the deeper behind the outline, the softer the reconstruction */
const F_SOFT =
  HEAD +
  `uniform sampler2D c,d;uniform isampler2D seed;uniform ivec2 isize;uniform float st;uniform int nn;layout(location=0)out vec4 o;layout(location=1)out vec4 od;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);o=texelFetch(c,p,0);od=texelFetch(d,p,0);if(o.a<.5)return;
 float L=length(vec2(texelFetch(seed,p,0).xy-p)),r=min(L*.22,14.)*st;if(r<.7)return;vec3 a=o.rgb;float w=1.,dd=od.r;
 for(int i=0;i<nn;i++){float t=float(i)*2.39996+st*1.7,q=sqrt((float(i)+.5)/16.)*r;ivec2 m=p+ivec2(round(vec2(cos(t),sin(t))*q));if(any(lessThan(m,ivec2(0)))||any(greaterThanEqual(m,isize)))continue;
  vec4 v=texelFetch(c,m,0);float z=texelFetch(d,m,0).r;if(v.a<.5||abs(z-od.r)>.15*od.r+.01)continue;a+=v.rgb;dd+=z;w+=1.;}
 o.rgb=a/w;od.r=dd/w;}`;

/* 3c — what must be imagined, and at which depth it stops being visible */
const F_GRID =
  HEAD +
  `uniform sampler2D edge,bcol;uniform vec2 k;uniform ivec2 isize;out vec4 o;
void main(){vec2 b=(gl_FragCoord.xy-.5)*k;o=vec4(0.);{vec4 e=texelFetch(edge,min(ivec2(b+.5*k),isize-1),0);o.a=e.b>0.||e.a>1.5?e.r:e.g;}
 for(int y=0;y<5;y++)for(int x=0;x<5;x++){ivec2 q=min(ivec2(b+(vec2(x,y)+.5)/5.*k),isize-1);vec4 e=texelFetch(edge,q,0);
  if(texelFetch(bcol,q,0).a>.5||e.a>1.5)o.r=max(o.r,e.r);
  if(e.a>.5&&e.r-e.g>o.g){o.g=e.r-e.g;o.b=e.r;}}}`;

/* 4 — separate the two layers so that, both sharp, they add up to the untouched photo */
const F_SPLIT =
  HEAD +
  LIN +
  `uniform sampler2D img,edge,ecol,fcol,bcol,bdis,mimg;uniform float lodA,lodB,vid;uniform sampler2D g0,g1,g2,g3,g4;uniform float n0,n1,n2,n3,n4;uniform vec2 gs;
/* bicubic, so a small mip never shows its grid */
vec3 fl(sampler2D t,vec2 uv,float l){float a=floor(l);vec3 r=vec3(0.);for(int k=0;k<2;k++){float L=a+float(k);vec2 z=vec2(textureSize(t,int(L))),x=uv*z-.5,f=fract(x);x-=f;vec2 w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f*f+3.*f*f*f)/6.,w3=f*f*f/6.,w2=1.-w0-w1-w3,A=w0+w1,B=w2+w3,p=(x-.5+w1/A)/z+0.,q=(x+1.5+w3/B)/z;
 vec3 c=(textureLod(t,vec2(p.x,p.y),L).rgb*A.x+textureLod(t,vec2(q.x,p.y),L).rgb*B.x)*A.y+(textureLod(t,vec2(p.x,q.y),L).rgb*A.x+textureLod(t,vec2(q.x,q.y),L).rgb*B.x)*B.y;r+=c*(k==0?1.-(l-a):l-a);}return lin(r);}
layout(location=0)out vec4 oF;layout(location=1)out vec4 oB;layout(location=2)out vec4 oD;layout(location=3)out vec4 oC;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec3 I=lin(texelFetch(img,p,0).rgb);vec4 e=texelFetch(edge,p,0);
 vec4 b=texelFetch(bcol,p,0);vec2 bz=texelFetch(bdis,p,0).rg;float db=bz.r;float a=e.b,d=e.r;vec3 F=I,B=I;
 bool ring=e.a>1.5;
 if(e.a<.5)a=1.;else if(a==0.&&!ring){a=1.;d=e.g;}
 vec2 uv=(vec2(p)+.5)/vec2(textureSize(img,0));
 vec4 fc=texelFetch(fcol,p,0);if(b.a<.5&&(ring||a<1.)&&fc.a>.5){b=vec4(fc.rgb,1.);db=e.g;bz.g=1.;}
 if(b.a>.5){float dn=e.r,L=bz.g;
  /* What shows behind an outline is whatever is immediately behind it. The wider reconstruction may only take over deeper in, and only where it agrees. */
  vec3 loc=b.rgb;if(fc.a>.5){vec3 t=sqrt(loc)-sqrt(fc.rgb);float m=smoothstep(.03,.12,dot(t,t))*smoothstep(10.,24.,L);vec3 u=sqrt(fc.rgb)-sqrt(texelFetch(ecol,p,0).rgb);if(abs(e.g-db)<.12*db+.04*dn)m*=smoothstep(.01,.05,dot(u,u));loc=mix(loc,fc.rgb,m);if(m>.5)db=e.g;}
  else if(L>20.){/* nothing clean close by: ask the nearest outline what lies behind it */
   vec4 z=vec4(0.);for(int k=0;k<32;k++){float r=k<8?2.:k<16?4.5:k<24?8.:12.,t=float(k)*.7853982+float(k>>3)*.39;ivec2 q=clamp(p+ivec2(round(vec2(cos(t),sin(t))*r)),ivec2(0),textureSize(img,0)-1);vec4 f=texelFetch(fcol,q,0),h=texelFetch(edge,q,0);
    if(f.a>.5&&h.a>.5&&abs(h.r-dn)<.1*dn&&abs(h.g-db)<.12*db+.01*dn){float w=exp(-r*.35);z+=vec4(sqrt(f.rgb),1.)*w;}}
   if(z.a>0.){vec3 c=z.rgb/z.a;loc=mix(loc,c*c,smoothstep(20.,32.,L)*smoothstep(0.,.05,z.a));}}
  B=loc;
  if(n0>0.&&dn>n0){float gl=vid>0.?0.:clamp(log2(1.+L*gs.x*.16),.35,3.2);vec3 G;
   if(n4>0.&&dn>n4)G=fl(g4,uv,gl);else if(n3>0.&&dn>n3)G=fl(g3,uv,gl);else if(n2>0.&&dn>n2)G=fl(g2,uv,gl);else if(n1>0.&&dn>n1)G=fl(g1,uv,gl);else G=fl(g0,uv,gl);
   vec3 t=sqrt(G)-sqrt(loc);B=mix(loc,G,smoothstep(4.,max(28.,vid),L)*(1.-smoothstep(.008,.05,dot(t,t))));}
  if(ring){/* outside the outline: lift the foreground's colour spill out of the background, keeping its texture */
   vec3 Q=B,C=sqrt(texelFetch(ecol,p,0).rgb),q=sqrt(Q),t=C-q,v=sqrt(I)-q;float l=dot(t,t),pr=clamp(dot(v,t)/max(l,1e-4),0.,1.);vec3 z=v-t*pr;
   /* a hair-thin collar of clean background. Where fringe and background do not explain the pixel, the photo is right and stays. */
   float odd=smoothstep(.012,.05,dot(z,z))*smoothstep(9.,16.,L);a=e.a<2.5?min(pr,mix(.6,1.,smoothstep(.8,.95,pr)))*smoothstep(.01,.05,l)*(1.-odd):0.;F=C*C;B=mix(Q,I,odd);}
  else if(a<1.){/* least coverage that still explains this pixel over a clean background */
   vec3 rq=mix((I-B)/max(1.-B,1e-3),1.-I/max(B,1e-3),vec3(lessThan(I,B)));float q=clamp(max(rq.r,max(rq.g,rq.b)),0.,1.);
   a=max(a,mix(q,1.,.3*smoothstep(0.,.3,q)));F=clamp((I-(1.-a)*B)/a,0.,1.);}}
 else{if(ring)d=e.g;a=1.;db=-1.;}

 /* lights: small and far brighter than their surroundings. Clouds and white walls are not lights. */
 vec3 I1=lum(I)>0.?textureLod(mimg,uv,1.).rgb:I;float m=min(mix(lum(I),max(I.r,max(I.g,I.b)),.5),mix(lum(I1),max(I1.r,max(I1.g,I1.b)),.5)*1.12);
 float la=lum(textureLod(mimg,uv,lodA).rgb),lb=lum(textureLod(mimg,uv,lodB).rgb);
 float hl=smoothstep(.8,1.,m)*(1.-smoothstep(.2,.4,lb/max(m,.01)))*(1.-smoothstep(.45,.8,la/max(m,.01)));
 oF=vec4(F*a,a); /* coverage-weighted, so filtering between pixels never drags colour across an outline */oB=vec4(B,1.);
 /* third layer: what stands behind the thing that stands behind */
 float tc=-1.;vec3 C=B;if(db>0.&&n0>0.){float y=db*.86;if(n4>0.&&y>n4){C=fl(g4,uv,1.);tc=n4;}else if(n3>0.&&y>n3){C=fl(g3,uv,1.);tc=n3;}else if(n2>0.&&y>n2){C=fl(g2,uv,1.);tc=n2;}else if(n1>0.&&y>n1){C=fl(g1,uv,1.);tc=n1;}else if(y>n0){C=fl(g0,uv,1.);tc=n0;}}
 oC=vec4(C,1.);oD=vec4(d,db,hl,tc<0.?-1.:tc*.35);}`;

/* 5 — relative depth to true reciprocal metres, seen from where this lens would stand */
/* The hidden layer is a reconstruction, so it can be held to a stricter standard than a photo: whatever a clear majority around it disagrees with is a flaw. */
const F_NEAT =
  HEAD +
  `uniform sampler2D tb,td,bdis;uniform float reach;uniform ivec2 isize;uniform float sc;layout(location=0)out vec4 oB;layout(location=1)out vec4 oD;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 B=texelFetch(tb,p,0),D=texelFetch(td,p,0);oB=B;oD=D;if(D.g<0.||texelFetch(bdis,p,0).g>reach)return;
 vec3 c[36];float z[36];vec3 m=vec3(0.);for(int k=0;k<36;k++){float r=(k<12?3.2:k<24?7.:13.)*sc,t=float(k%12)*.5235988+float(k/12)*.26;ivec2 q=clamp(p+ivec2(round(vec2(cos(t),sin(t))*r)),ivec2(0),isize-1);c[k]=sqrt(texelFetch(tb,q,0).rgb);vec4 d=texelFetch(td,q,0);z[k]=d.g<0.?d.r:d.g;m+=c[k];}
 m/=36.;float w=0.,y=0.;for(int i=0;i<3;i++){vec3 a=vec3(0.);w=0.;y=0.;for(int k=0;k<36;k++){vec3 v=c[k]-m;float g=exp(-dot(v,v)*(i==0?8.:30.));a+=c[k]*g;y+=z[k]*g;w+=g;}m=a/w;y/=w;}
 vec3 v=sqrt(B.rgb)-m;float f=smoothstep(.004,.02,dot(v,v))*smoothstep(.5,.68,w/36.);oB=vec4(mix(B.rgb,m*m,f),1.);oD.g=mix(D.g,min(y,D.r),f);}`;
const F_REMAP =
  HEAD +
  `uniform sampler2D dis;uniform float scale,dolly,zmin,lip;out vec4 o;
float m(float d){if(d<0.)return -1.;float z=1./max(d*scale,1e-5)+dolly;if(z<zmin)z=zmin*exp((z-zmin)/zmin);return 1./z;}
void main(){vec4 d_=texelFetch(dis,ivec2(gl_FragCoord.xy),0);float g=m(d_.g),f=0.;if(d_.g>=0.){ivec2 p=ivec2(gl_FragCoord.xy),z=textureSize(dis,0)-1;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){float q=texelFetch(dis,clamp(p+ivec2(x,y),ivec2(0),z),0).g;if(q>=0.&&abs(m(q)-g)>.1*g+.003)f=1.;}}
 /* A measured outline sags towards what is behind it, so its rim would cross the focus distance and stay hard. Carry the depth found just inside the outline out to its edge. */
 float r=d_.r;if(d_.g>=0.&&lip>.5&&d_.r>d_.g*1.08){ivec2 p=ivec2(gl_FragCoord.xy),z=textureSize(dis,0)-1;float s=0.,w=0.,e=0.;for(int k=0;k<48;k++){float t=float(k)*.3926991+float(k/16)*.13,q=k<16?lip:k<32?lip*.66:lip*.33;vec2 v=texelFetch(dis,clamp(p+ivec2(round(vec2(cos(t),sin(t))*q)),ivec2(0),z),0).rg;if(v.x<d_.r*.86)e+=1.;else if(v.x>d_.r&&v.x<d_.r*1.3){float h=v.x-d_.r;h*=h;h*=h;s+=v.x*h;w+=h;}}if(w>0.)r=mix(r,s/w,smoothstep(0.,7.,e));}
 o=vec4(m(r),g,min(d_.b,.99)*.5+f,m(d_.a));}`;
const F_TILE =
  HEAD +
  `uniform sampler2D dis;uniform ivec2 isize;uniform int T;out vec4 o;
void main(){ivec2 b=ivec2(gl_FragCoord.xy)*T;float lo=1e9,hi=-1e9;
 for(int y=0;y<T;y++)for(int x=0;x<T;x++){ivec2 q=b+ivec2(x,y);if(q.x>=isize.x||q.y>=isize.y)continue;vec3 d=texelFetch(dis,q,0).rga;
  lo=min(lo,d.x);hi=max(hi,d.x);if(d.y>=0.)lo=min(lo,d.y);if(d.z>=0.)lo=min(lo,d.z);}
 o=vec4(lo,hi,0.,0.);}`;
const F_DILATE =
  HEAD +
  `uniform sampler2D til;uniform ivec2 tsize;uniform float K,foc,rmax;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int R=int(ceil(rmax/16.))+1;vec2 r=texelFetch(til,p,0).rg;
 for(int y=-R;y<=R;y++)for(int x=-R;x<=R;x++){ivec2 q=p+ivec2(x,y);if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,tsize)))continue;
  vec2 d=texelFetch(til,q,0).rg;float g=max(0.,length(vec2(max(abs(x)-1,0),max(abs(y)-1,0)))*16.);
  float gk=g/K;
  /* everything in that tile whose blur is wide enough to reach this one */
  if(d.x<=foc-gk){r.x=min(r.x,d.x);r.y=max(r.y,min(d.y,foc-gk));}if(d.y>=foc+gk){r.y=max(r.y,d.y);r.x=min(r.x,max(d.x,foc+gk));}}
 o=vec4(r,0.,0.);}`;

/* 6 — the lens */
const F_TRACE =
  HEAD +
  `uniform sampler2D tF,tB,tC,dis,til,prev,prev2,tI;uniform vec2 size,org;uniform float px,K,foc,rmax,lod;
uniform vec2 ana,cen;uniform float cap_;uniform float hdiag;uniform int spp,frame,nmax;uniform float stepPx;
uniform float blades,round_,brot,ce,ceR,sa,ca,apo,obs,hi;uniform vec2 off;layout(location=0)out vec4 o;layout(location=1)out vec4 os;
/* light sources clipped by the camera regain their energy as they spread */
float gn(float hl,float df){return 1.+hi*fract(hl)*2.*smoothstep(2.5,9.,abs(df)*K/px);}
uint rev(uint x){x=(x<<16)|(x>>16);x=((x&0x00ff00ffu)<<8)|((x&0xff00ff00u)>>8);x=((x&0x0f0f0f0fu)<<4)|((x&0xf0f0f0f0u)>>4);x=((x&0x33333333u)<<2)|((x&0xccccccccu)>>2);return((x&0x55555555u)<<1)|((x&0xaaaaaaaau)>>1);}
uint lk(uint x,uint s){x+=s;x^=x*0x6c50b47cu;x^=x*0xb82f1e52u;x^=x*0xc7afe638u;x^=x*0x8d22f6e6u;return x;}
uint owen(uint i,uint s){return rev(lk(rev(i),s));}
/* radical inverse of the index already lives in bit-reversed space */
float owen_(uint i,uint s){return float(rev(lk(rev(rev(i)),s)));}
uint sob(uint i){uint r=0u,v=1u<<31;for(int k=0;k<14&&i!=0u;k++){if((i&1u)==1u)r^=v;i>>=1;v^=v>>1;}return rev(r);}
#define ADD(C,A,D) {float kk=smoothstep(1.6,4.2,abs(D)*K/px);vec3 cc=C;cb+=vec4(cc,A)*kk;cs+=vec4(cc*(1.-kk),(A)*kk*min(abs(D)*K/px,99.));}
/* Layers only where they are needed: while both sides of an outline move together, the untouched photo is the truth. */
vec4 lay(vec2 u,vec2 d){vec4 f=textureLod(tF,u,lod);
 /* a neighbour that holds this same surface as its back layer is not a gap */
 if(f.a<.996&&lod<.5){vec2 q=u*size-.5;ivec2 i=ivec2(floor(q)),m=ivec2(size)-1;q-=vec2(i);f=vec4(0.);for(int k=0;k<4;k++){ivec2 o_=ivec2(k&1,k>>1),j=clamp(i+o_,ivec2(0),m);float g=(o_.x==1?q.x:1.-q.x)*(o_.y==1?q.y:1.-q.y);vec2 z=texelFetch(dis,j,0).rg;vec4 c=texelFetch(tF,j,0);if(z.y>=0.&&z.x>d.x*1.12+.003&&abs(z.y-d.x)<.15*d.x+.003)c=vec4(texelFetch(tB,j,0).rgb,1.);f+=c*g;}}
 if(d.y>=0.){float k=smoothstep(1.2,5.,(d.x-d.y)*K/px);if(k<1.)f=mix(vec4(textureLod(tI,u,lod).rgb,1.),f,k);}return f;}
/* The back layer jumps where one background ends and a farther one begins: blend only samples that lie at the same distance. */
vec3 bk_(vec2 q,float y,float fl){if(lod>.5||y<0.||fl<1.)return textureLod(tB,q/size,lod).rgb;vec2 u=q-.5;ivec2 i=ivec2(floor(u)),m=ivec2(size)-1;vec2 f=u-vec2(i);vec3 c=vec3(0.);float w=0.;
 for(int k=0;k<4;k++){ivec2 o_=ivec2(k&1,k>>1),j=clamp(i+o_,ivec2(0),m);float g=(o_.x==1?f.x:1.-f.x)*(o_.y==1?f.y:1.-f.y),z=texelFetch(dis,j,0).g;if(z>=0.&&abs(z-y)>.12*y+.004)g*=.0005;c+=texelFetch(tB,j,0).rgb*g;w+=g;}return c/max(w,1e-6);}
vec3 fr(vec2 q,vec2 d,float g){vec4 f=lay(q/size,d);return f.rgb*g+(1.-f.a)*bk_(q,d.y,1.);}
uvec3 pcg(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){vec2 fc=gl_FragCoord.xy+off;vec2 p=org+fc*px;
 if(any(lessThan(p,vec2(0.)))||any(greaterThanEqual(p,size))){o=vec4(0.);os=vec4(0.);return;}
 vec2 inv=1./size;vec2 rg=texelFetch(til,ivec2(p/16.),0).rg;
 float cap=rmax/K;float dhi=min(rg.y,foc+cap),dlo=max(rg.x,foc-cap);
 float Rn=max(abs(dhi-foc),abs(dlo-foc))*K;
 /* a small blur is finished after a few rays; only wide blur needs many */
 if(frame>0&&float(frame*spp)>=min(cap_,40.+11.*min(Rn,rmax)/px)){o=texelFetch(prev,ivec2(gl_FragCoord.xy),0);os=texelFetch(prev2,ivec2(gl_FragCoord.xy),0);return;}
 vec4 ab=vec4(0.),as_=vec4(0.);float W=0.;
 if(Rn<.45*px){as_.rgb=textureLod(tI,p*inv,lod).rgb;W=1.;}
 else{
 /* Owen-scrambled Sobol points: every frame continues the same sequence, so error falls far faster than noise */
 ivec2 ip=ivec2(fc);uvec3 hh=pcg(uvec3(ip,7));uint base=uint(frame*spp);
 vec2 fld=(p-cen)/hdiag;
 /* everything within reach stands at one distance: no layers to resolve */
 bool flat_=(dhi-dlo)*K<.75*px;float dm=(dhi+dlo)*.5-foc;
 for(int i=0;i<spp;i++){float k=float(i);
  uint ix=owen(base+uint(i),hh.z);vec2 u=vec2(owen_(ix,hh.x),owen_(sob(ix),hh.y))*2.3283064365e-10;float xi=fract(float(hh.x>>8)*5.9604645e-8+float(base+uint(i))*.61803398875);
  float r=sqrt(u.x),th=u.y*6.2831853;
  if(blades>2.){float sg=6.2831853/blades,t=mod(th+brot,sg)-sg*.5;r*=mix(cos(sg*.5)/cos(t),1.,round_);}
  vec2 a=r*vec2(cos(th),sin(th));
  if(r<obs)continue;
  vec2 cl=a+fld*ce;if(dot(cl,cl)>ceR*ceR)continue;
  a*=ana;vec2 ak=a*K;float la=length(ak);
  vec4 cb=vec4(0.),cs=vec4(0.);float hd=0.;
  if(flat_){vec2 q=clamp(p-ak*dm,vec2(.5),size-.5);ADD(textureLod(tI,q*inv,lod).rgb*gn(texelFetch(dis,ivec2(q),0).b,dm),1.,dm)hd=dm;}
  else{
  float span=la*(dhi-dlo);int n=int(clamp(ceil(span/stepPx),1.,float(nmax)));
  float dt=(dhi-dlo)/float(n)+1e-7;float T=1.;float ps=-9.;bool above=true;vec2 q=p;vec2 pd=vec2(-9.);float pt=1e9;
  for(int s=0;s<=n;s++){float t=max(dhi-(float(s)+xi)*dt+dt*.0,dlo-1e-7);if(s==n)t=dlo-1e-7;
   q=p-ak*(t-foc);q=clamp(q,vec2(.5),size-.5);ivec2 iq=ivec2(q);vec4 d=texelFetch(dis,iq,0);float s0=min(d.x,foc+cap);
   /* a ray only meets the back layer from above; one that slipped in behind it goes on to the third */
   bool hb=d.w<0.||s==0||d.y-t<=max(dt*1.5,1.5*px/K)||(pt>pd.y&&pd.y>=0.&&abs(d.y-pd.y)<=dt*1.6+.06*d.y)||(pt>pd.x&&abs(d.y-pd.x)<=dt*1.6+.06*d.y);
   /* the same surface can be the back layer in one pixel and the front one in the next */
   bool over=pt>pd.y&&pd.y>=0.&&abs(s0-pd.y)<=dt*1.6+.2*s0;pd=d.xy;pt=t;
   if(t<=s0){
    bool cont=above&&ps>-1.&&abs(s0-ps)<=dt*1.6+.05*s0;
    if(s0-t<=max(dt,1.3*px/K)||cont||over||(s==0&&s0>=dhi-dt)){
     vec2 e=clamp(p-ak*(s0-foc),vec2(.5),size-.5);float se=texelFetch(dis,ivec2(e),0).r;if(abs(se-s0)<dt+.03*s0)q=e;
     vec4 f=lay(q*inv,d.xy);float al=f.a;
     ADD(f.rgb*gn(d.z,s0-foc)*T,T*al,s0-foc)hd+=T*al*(s0-foc);T*=1.-al;above=false;ps=s0;
     if(T<.02)break;
     if(d.y>=0.&&t<=d.y&&hb){ADD(bk_(q,d.y,d.z)*T,T,d.y-foc)hd+=T*(d.y-foc);T=0.;break;}
     continue;}
    above=false;
    if(d.y>=0.&&t<=d.y&&!hb)pd.y=-9.;
    if(d.y>=0.&&t<=d.y&&hb){vec2 e=clamp(p-ak*(d.y-foc),vec2(.5),size-.5);vec2 de=texelFetch(dis,ivec2(e),0).rg;
      if(de.y>=0.&&abs(de.y-d.y)<dt+.05*d.y)q=e;
      ADD(bk_(q,d.y,d.z)*T,T,d.y-foc)hd+=T*(d.y-foc);T=0.;break;}
   }else above=true;
   ps=s0;}
  if(T>.02){ivec2 iq=ivec2(q);vec4 d=texelFetch(dis,iq,0);if(d.y>=0.&&d.w>=0.&&d.y>dlo+dt*2.&&pd.y<-5.){float dz=d.w-foc;ADD(textureLod(tC,q*inv,lod).rgb*T,T,dz)hd+=T*dz;}else{bool bk=d.y>=0.&&d.x>dlo+dt*2.;
   float dz=(bk?d.y:d.x)-foc;ADD((bk?bk_(q,d.y,d.z):fr(q,d.xy,gn(d.z,dz)))*T,T,dz)hd+=T*((bk?d.y:d.x)-foc);}}
  }
  float df=hd*K;float sg=clamp(df*.12,-1.,1.);
  float rr=r*r*2.-1.;float w=max(0.,1.-sa*sg*(2.2*r*r*r*r-.733));if(apo>0.)w*=exp(-apo*r*r);
  vec3 wc=vec3(w);wc*=1.+ca*.5*sg*rr*vec3(-.9,1.,-.8);
  wc=max(wc,0.);ab+=vec4(cb.rgb*wc,cb.a*w);as_+=vec4(cs.rgb*wc,cs.a*w);W+=w;}
 if(W>0.){ab/=W;as_/=W;}else{ab=vec4(0.);as_=vec4(textureLod(tI,p*inv,lod).rgb,0.);}
 }
 if(frame>0){float k=1./float(frame+1);ab=mix(texelFetch(prev,ivec2(gl_FragCoord.xy),0),ab,k);as_=mix(texelFetch(prev2,ivec2(gl_FragCoord.xy),0),as_,k);}
 o=ab;os=as_;}`;

/* 6b — resolve. Defocused light is smooth by nature, so it can be filtered freely; sharp detail never touches the filter. */
const F_RES =
  HEAD +
  `uniform sampler2D tb,ts,tr;uniform float n;uniform int last;out vec4 o;
void main(){ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tb,0)-1;vec4 b=texelFetch(tb,p,0),s=texelFetch(ts,p,0);
 /* average blur here, looking around a little because one pixel alone is noisy */
 float rs=0.,ws=0.,am=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ivec2 q=clamp(p+ivec2(x,y)*2,ivec2(0),m);float a=texelFetch(tb,q,0).a;rs+=texelFetch(ts,q,0).a;ws+=a;am=max(am,a);}
 if(am<.003){o=last==1?vec4(b.rgb+s.rgb,1.-b.a):b;return;}
 float r=rs/max(ws,1e-4),lo=clamp(sqrt(48./n),.35,1.),st=last==1?1.:max(1.,mix(1.,clamp(r/9.,1.,2.6),lo)),tol=.05+.17*lo;
 vec4 c=vec4(0.);float w=0.;for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){vec2 v=vec2(x,y);float r2=dot(v,v);if(r2>(last==1?5.5:11.))continue;vec4 q=texelFetch(tb,clamp(p+ivec2(round(v*st)),ivec2(0),m),0);float d=(q.a-b.a)/tol,g=exp(-r2*.17-d*d*.5);c+=q*g;w+=g;}
 c/=w;if(last==0){o=c;return;}float w0=1.-texelFetch(tr,p,0).a,w1=1.-c.a;vec3 sh=s.rgb;if(w0>.02)sh*=clamp(w1/w0,0.,3.);
 o=vec4(c.rgb+sh,w1);}`;

/* 7 — resolve to display */
const F_SHOW =
  HEAD +
  LIN +
  `uniform sampler2D acc,img,dis;uniform vec2 rect,rsize,size,org,cen;uniform float px,hi,den,vig,hdiag,grain,seed,K,foc,cocpx,fade,lod;
uniform int mode,flip;uniform vec2 asc;uniform float dith;uniform int fm;uniform vec2 fp,fr;uniform float fs;uniform float dnear,dfar,vH;out vec4 o;
/* film-like shoulder for energy above display white; sharp areas pass untouched */
vec3 co(vec3 c,float s){vec3 k=vec3(.8),y=mix(c,k+(1.-k)*(1.-exp(-(c-k)/(1.-k))),step(k,c));float m=max(c.r,max(c.g,c.b));float w=smoothstep(1.,1.6,m)*(1.-s);return mix(min(c,1.),y,w);}
float hs(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float gs(vec2 p){return (hs(p)+hs(p+17.3)+hs(p+41.7)+hs(p+77.1)-2.)*1.73;}
vec3 turbo(float x){x=clamp(x,0.,1.);vec4 v=vec4(1.,x,x*x,x*x*x);vec2 w=v.zw*v.z;
 return vec3(dot(v,vec4(.1357,4.6154,-42.6603,132.1311))+dot(w,vec2(-152.9424,59.2864)),dot(v,vec4(.0914,2.1942,4.8430,-14.1850))+dot(w,vec2(4.2773,2.8296)),dot(v,vec4(.1067,12.6419,-60.5820,110.3628))+dot(w,vec2(-89.9031,27.3482)));}
vec4 A(vec2 f){return texture(acc,f*asc/vec2(textureSize(acc,0)));}
vec3 I(vec2 f){return textureLod(img,clamp((org+f*px)/size,0.,1.),lod).rgb;}
void main(){vec2 f=vec2(gl_FragCoord.x,flip==1?vH-gl_FragCoord.y:gl_FragCoord.y)-rect;
 if(any(lessThan(f,vec2(0.)))||any(greaterThanEqual(f,rsize))){o=vec4(0.,0.,0.,1.);return;}
 ivec2 ip=ivec2(f);vec2 s=org+f*px;bool out_=any(lessThan(s,vec2(0.)))||any(greaterThanEqual(s,size));
 if(out_){o=vec4(0.,0.,0.,1.);return;}
 vec4 c=A(f);ip=ivec2(f*asc);
 vec3 k=co(c.rgb,c.a);float bl=1.-c.a;
 if(vig>0.){vec2 v=(s-cen)/hdiag;float r=dot(v,v);k*=mix(1.,1./((1.+r*.9)*(1.+r*.9)),vig);}
 vec3 e=enc(k);
 if(grain>0.){float l=lum(e);e+=gs(floor(f)+seed)*grain*bl*(.35+1.3*sqrt(max(l*(1.-l),0.)));}
 if(mode==1){e=enc(textureLod(img,s/size,lod).rgb);}
 float dv=texelFetch(dis,ivec2(s),0).r;
 if(mode==2){float t=pow(clamp((dv-dfar)/(dnear-dfar),0.,1.),.5);e=turbo(.06+.88*t)*.92;float z=abs(dv-foc)*K;e=mix(e,vec3(1.),.85*(1.-smoothstep(cocpx*.8,cocpx*1.1+.2,z))*step(.5,fract((f.x+f.y)/7.)));}
 if(mode==3){float z=abs(dv-foc)*K;float m=1.-smoothstep(cocpx*.9,cocpx*1.1,z);vec2 g=vec2(1.)/size;
  float ed=length(textureLod(img,s*g+g*vec2(1.5,0.)*px,lod).rgb-textureLod(img,s*g-g*vec2(1.5,0.)*px,lod).rgb)+length(textureLod(img,s*g+g*vec2(0.,1.5)*px,lod).rgb-textureLod(img,s*g-g*vec2(0.,1.5)*px,lod).rgb);
  e=mix(e,vec3(.36,1.,.49),m*smoothstep(.05,.16,ed));}
 if(fm>0){vec2 g=f-fp;float R=fr.x,r=length(g);
  if(fm==1){/* rangefinder: two sharp images that meet only when the distance is right */
   vec2 q=abs(g)-fr;float in_=1.-smoothstep(-1.2,.6,max(q.x,q.y));vec3 k2=enc((I(f)*1.04+I(f+vec2(fs,0.))*1.04*vec3(1.05,1.,.86))*.5);e=mix(e,k2*vec3(.97,.95,.85),in_);}
  if(fm==2){/* split prism in a microprism collar */
   float in_=1.-smoothstep(R-1.2,R+.4,r),core=1.-smoothstep(R*.5-.8,R*.5+.8,r);vec3 a=enc(I(f+vec2(g.y<0.?fs*.5:-fs*.5,0.)));
   vec2 c0=floor(g/5.)*5.+2.5,w=g-c0;float tri=step(abs(w.x),abs(w.y));vec2 dir=tri>.5?vec2(0.,w.y<0.?-1.:1.):vec2(w.x<0.?-1.:1.,0.);vec3 b=enc(I(f+dir*fs*.42))*(1.+.07*(dir.x+dir.y)*min(1.,abs(fs)*.08));e=mix(e,mix(b,a,core),in_);}
  if(fm==3){/* loupe: the finished picture, enlarged, in-focus detail picked out in green */
   float in_=1.-smoothstep(R-1.2,R+.4,r);vec2 q=fp+g/2.6;vec4 z=A(q);vec3 k2=enc(co(z.rgb,z.a));vec2 t=vec2(1.2,0.);float ed=length(I(q+t.xy)-I(q-t.xy))+length(I(q+t.yx)-I(q-t.yx));
   float zd=abs(texelFetch(dis,ivec2(clamp(org+q*px,vec2(0.),size-1.)),0).r-foc)*K;k2=mix(k2,vec3(.36,1.,.5),(1.-smoothstep(cocpx*.9,cocpx*1.3,zd))*smoothstep(.1,.3,ed)*.75);e=mix(e,k2,in_);}}
 e+=dith*(hs(f)+hs(f+31.7)-1.)*.5/255.;o=vec4(clamp(e,0.,1.)*fade,1.);}`;

const clamp_ = (v, a, b) => Math.min(b, Math.max(a, v));
class Engine {
  constructor(cv) {
    const g = (this.g = cv.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
      desynchronized: false,
    }));
    if (!g) throw Error('This browser has no WebGL2');
    this.cv = cv;
    if (!g.getExtension('EXT_color_buffer_float')) throw Error('This graphics card cannot render to float textures');
    this.maxTex = g.getParameter(g.MAX_TEXTURE_SIZE);
    this.P = {};
    g.bindVertexArray(g.createVertexArray());
    const di = g.getExtension('WEBGL_debug_renderer_info');
    this.gpu = di ? g.getParameter(di.UNMASKED_RENDERER_WEBGL) : '';
    this.pc = g.getExtension('KHR_parallel_shader_compile');
    for (const [k, s] of Object.entries({
      edge: F_EDGE,
      tidy: F_TIDY,
      crumb: F_CRUMB,
      res: F_RES,
      seed: F_SEED,
      jfa: F_JFA,
      back: F_BACK,
      soft: F_SOFT,
      grid: F_GRID,
      split: F_SPLIT,
      neat: F_NEAT,
      remap: F_REMAP,
      tile: F_TILE,
      dilate: F_DILATE,
      trace: F_TRACE,
      show: F_SHOW,
    }))
      this.compile(k, s);
    for (const k in this.P) this.link(k);
    this.check();
  }
  /* Drivers finish compiling at the first draw, so make that draw here, tiny, and fail loudly rather than show a blank picture. */
  check() {
    const g = this.g,
      A = g.RGBA32F,
      B = g.RGBA16F,
      C = g.SRGB8_ALPHA8,
      D = g.RG32F,
      I = g.RG16I,
      M = {
        edge: [A, B, B],
        tidy: [A],
        crumb: [A],
        seed: [I],
        jfa: [I],
        back: [B, D],
        soft: [B, D],
        grid: [A],
        split: [C, B, A, C],
        neat: [C, A],
        remap: [A],
        tile: [D],
        dilate: [D],
        trace: [A, A],
        res: [B],
        show: [g.RGBA8],
      };
    const f = this.tex(4, 4, A),
      n = this.tex(4, 4, I);
    while (g.getError());
    for (const k in M) {
      const u = {},
        ts = M[k].map((q) => this.tex(4, 4, q)),
        b = this.fbo(...ts);
      for (const x in this.P[k].u) {
        const t = this.P[k].u[x].t;
        if (t === g.SAMPLER_2D) u[x] = f;
        else if (t === g.INT_SAMPLER_2D) u[x] = n;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, b);
      g.viewport(0, 0, 4, 4);
      g.useProgram(this.P[k].p);
      let z = 0;
      for (const x in u) {
        g.activeTexture(g.TEXTURE0 + z);
        g.bindTexture(g.TEXTURE_2D, u[x]);
        g.uniform1i(this.P[k].u[x].l, z++);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      const e = g.getError();
      for (const t of ts) g.deleteTexture(t);
      g.deleteFramebuffer(b);
      if (e || g.isContextLost())
        throw Error('Your graphics driver rejected the "' + k + '" step (code ' + e + '). Send me this line.');
    }
    g.deleteTexture(f);
    g.deleteTexture(n);
    g.activeTexture(g.TEXTURE0);
  }
  compile(k, fs) {
    const g = this.g,
      p = g.createProgram();
    const mk = (t, s) => {
      const h = g.createShader(t);
      g.shaderSource(h, s);
      g.compileShader(h);
      g.attachShader(p, h);
      return h;
    };
    const v = mk(g.VERTEX_SHADER, VS),
      f = mk(g.FRAGMENT_SHADER, fs);
    g.linkProgram(p);
    this.P[k] = { p, f };
  }
  link(k) {
    const g = this.g,
      o = this.P[k];
    if (!g.getProgramParameter(o.p, g.LINK_STATUS))
      throw Error(k + ': ' + (g.getShaderInfoLog(o.f) || g.getProgramInfoLog(o.p)));
    o.u = {};
    const n = g.getProgramParameter(o.p, g.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const a = g.getActiveUniform(o.p, i);
      o.u[a.name] = { l: g.getUniformLocation(o.p, a.name), t: a.type };
    }
  }
  tex(w, h, f, lin, mip) {
    const g = this.g,
      t = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, t);
    const lv = mip ? 1 + Math.floor(Math.log2(Math.max(w, h))) : 1;
    g.texStorage2D(g.TEXTURE_2D, lv, f, w, h);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, mip ? g.LINEAR_MIPMAP_LINEAR : lin ? g.LINEAR : g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, lin || mip ? g.LINEAR : g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    return Object.assign(t, { w, h });
  }
  fbo(...ts) {
    const g = this.g,
      f = g.createFramebuffer();
    g.bindFramebuffer(g.FRAMEBUFFER, f);
    ts.forEach((t, i) => g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0 + i, g.TEXTURE_2D, t, 0));
    g.drawBuffers(ts.map((_, i) => g.COLOR_ATTACHMENT0 + i));
    return f;
  }
  run(k, f, w, h, U, x = 0, y = 0) {
    const g = this.g,
      o = this.P[k];
    g.useProgram(o.p);
    g.bindFramebuffer(g.FRAMEBUFFER, f);
    g.viewport(x, y, w, h);
    let n = 0;
    for (const q in U) {
      const u = o.u[q];
      if (!u) continue;
      const v = U[q];
      switch (u.t) {
        case g.FLOAT:
          g.uniform1f(u.l, v);
          break;
        case g.FLOAT_VEC2:
          g.uniform2f(u.l, v[0], v[1]);
          break;
        case g.INT:
          g.uniform1i(u.l, v);
          break;
        case g.INT_VEC2:
          g.uniform2i(u.l, v[0], v[1]);
          break;
        default:
          g.activeTexture(g.TEXTURE0 + n);
          g.bindTexture(g.TEXTURE_2D, v);
          g.uniform1i(u.l, n++);
      }
    }
    g.drawArrays(g.TRIANGLES, 0, 3);
  }
  /* src: ImageBitmap/canvas at w×h. depth: {data,w,h,max} */
  /* A scene owns every texture it needs, so a video can pour frames into it without allocating. */
  alloc(w, h, dw, dh) {
    const g = this.g,
      s = { w, h, dw, dh, T: [], B: [] },
      K = (...a) => {
        const t = this.tex(...a);
        s.T.push(t);
        return t;
      },
      F = (...a) => {
        const f = this.fbo(...a);
        s.B.push(f);
        return f;
      };
    s.img = K(w, h, g.SRGB8_ALPHA8, 1, 1);
    s.F = K(w, h, g.SRGB8_ALPHA8, 1, 1);
    s.Bk = K(w, h, g.SRGB8_ALPHA8, 1, 1);
    s.raw = K(w, h, g.RGBA32F);
    s.Ck = K(w, h, g.SRGB8_ALPHA8, 0, 1);
    s.fs = F(s.F, s.Bk, s.raw, s.Ck);
    s.dis = K(w, h, g.RGBA32F);
    s.fd = F(s.dis);
    s.tw = Math.ceil(w / 16);
    s.th = Math.ceil(h / 16);
    s.t0 = K(s.tw, s.th, g.RG32F);
    s.t1 = K(s.tw, s.th, g.RG32F);
    s.f0 = F(s.t0);
    s.f1 = F(s.t1);
    const W = (s.w1 = {}),
      q = (s.w2 = []),
      k = (n, ...a) => (W[n] = this.tex(...a)),
      f = (...a) => {
        const b = this.fbo(...a);
        q.push(b);
        return b;
      };
    k('raw', w, h, g.RGBA8);
    k('net', dw, dh, g.R16F, 1);
    k('edge', w, h, g.RGBA32F);
    k('ecol', w, h, g.RGBA16F);
    k('fcol', w, h, g.RGBA16F);
    k('edg2', w, h, g.RGBA32F);
    W.fe = f(W.edge, W.ecol, W.fcol);
    W.fg = f(W.edg2);
    W.fh = f(W.edge);
    k('ja', w, h, g.RG16I);
    k('jb', w, h, g.RG16I);
    W.fja = f(W.ja);
    W.fjb = f(W.jb);
    k('bc', w, h, g.RGBA16F);
    k('bd', w, h, g.RG32F);
    k('b2', w, h, g.RGBA16F);
    k('d2', w, h, g.RG32F);
    W.fB = f(W.bc, W.bd);
    W.fC = f(W.b2, W.d2);
    W.fS = f(s.F, W.b2, W.edge, s.Ck);
    W.fT = f(s.Bk, s.raw);
    return s;
  }
  build(src, w, h, depth, fill) {
    const s = this.alloc(w, h, depth.w, depth.h);
    this.pour(s, src, depth, fill);
    return s;
  }
  pour(s, src, depth, fill, lite) {
    s.lite = lite;
    const g = this.g,
      { w, h } = s,
      W = s.w1;
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, s.img);
    g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, g.RGBA, g.UNSIGNED_BYTE, src);
    g.generateMipmap(g.TEXTURE_2D);
    g.bindTexture(g.TEXTURE_2D, W.raw);
    g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, g.RGBA, g.UNSIGNED_BYTE, src);
    g.bindTexture(g.TEXTURE_2D, W.net);
    g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, depth.w, depth.h, g.RED, g.FLOAT, depth.data);
    const is = [w, h],
      tau = 0.02 * depth.max,
      { raw } = W,
      edge = W.edg2;
    this.run('edge', W.fe, w, h, {
      img: raw,
      net: W.net,
      size: is,
      nsize: [depth.w, depth.h],
      dmax: depth.max,
      r6: lite ? 4 : 6,
      rs: lite ? 0.63 : 0.42,
    });
    {
      const st = clamp_((w / depth.w) * 0.5, 1, 2);
      this.run('tidy', W.fg, w, h, { img: raw, edge: W.edge, isize: is, st });
      if (!lite) {
        this.run('crumb', W.fh, w, h, {
          img: raw,
          edge: W.edg2,
          net: W.net,
          isize: is,
          nsize: [depth.w, depth.h],
          tau,
        });
        this.run('tidy', W.fg, w, h, { img: raw, edge: W.edge, isize: is, st: 1 });
      }
    }
    this.run('seed', W.fja, w, h, { edge, isize: is });
    const maxr = Math.round(Math.min(w, h) * (lite ? 0.19 : 0.3));
    let st = 1;
    while (st * 2 < maxr) st *= 2;
    const steps = [];
    for (let q = st; q >= 1; q >>= 1) steps.push(q);
    if (!lite) steps.push(2, 1);
    let cur = [W.ja, W.fja],
      nx = [W.jb, W.fjb];
    for (const q of steps) {
      this.run('jfa', nx[1], w, h, { edge, seed: cur[0], isize: is, st: q, tau });
      [cur, nx] = [nx, cur];
    }
    this.run('back', W.fB, w, h, { img: raw, edge, seed: cur[0], isize: is, tau, maxr, nn: lite ? 9 : 20 });
    this.run('soft', W.fC, w, h, { c: W.bc, d: W.bd, seed: cur[0], isize: is, st: 1, nn: lite ? 8 : 16 });
    this.run('soft', W.fB, w, h, { c: W.b2, d: W.d2, seed: cur[0], isize: is, st: 0.6, nn: lite ? 5 : 16 });
    this.split(s, fill);
  }
  /* fill: [{t, tex source}] nearest last, or null for the built-in reconstruction */
  split(s, fill) {
    const g = this.g,
      { raw, edg2: edge, ecol, fcol, bc, bd } = s.w1,
      G = [raw, raw, raw, raw, raw],
      n = [0, 0, 0, 0, 0],
      tt = [];
    (fill || []).forEach((f, i) => {
      const t = this.tex(f.w, f.h, g.RGBA8, 1, 1);
      g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, f.w, f.h, g.RGBA, g.UNSIGNED_BYTE, f.data);
      g.generateMipmap(g.TEXTURE_2D);
      G[i] = t;
      n[i] = f.t;
      tt.push(t);
    });
    this.run('split', s.w1.fS, s.w, s.h, {
      img: raw,
      edge,
      ecol,
      fcol,
      bcol: bc,
      bdis: bd,
      mimg: s.img,
      lodA: Math.log2(s.w * 0.008),
      lodB: Math.log2(s.w * 0.035),
      g0: G[0],
      g1: G[1],
      g2: G[2],
      g3: G[3],
      g4: G[4],
      n0: n[0],
      n1: n[1],
      n2: n[2],
      n3: n[3],
      n4: n[4],
      gs: fill && fill[0] ? [fill[0].w / s.w, fill[0].h / s.h] : [1, 1],
      vid: fill && fill.calm ? Math.min(s.w, s.h) * 0.05 : 0,
    });
    this.run('neat', s.w1.fT, s.w, s.h, {
      tb: s.w1.b2,
      td: s.w1.edge,
      bdis: s.w1.bd,
      reach: Math.min(s.w, s.h) * (s.lite ? 0.06 : 0.12),
      isize: [s.w, s.h],
      sc: clamp_(s.w / 2560, 0.6, 2),
    });
    for (const t of [s.F, s.Bk]) {
      g.bindTexture(g.TEXTURE_2D, t);
      g.generateMipmap(g.TEXTURE_2D);
    }
    tt.forEach((t) => g.deleteTexture(t));
    s.mk = '';
  }
  slim(s) {
    const g = this.g;
    if (s.w1) {
      for (const k in s.w1) if (k[0] !== 'f') g.deleteTexture(s.w1[k]);
      for (const f of s.w2) g.deleteFramebuffer(f);
      s.w1 = s.w2 = null;
    }
  }
  free(o) {
    const g = this.g;
    if (!o) return;
    this.slim(o);
    for (const t of o.T || []) g.deleteTexture(t);
    for (const f of o.B || []) g.deleteFramebuffer(f);
  }
  /* masks for the fill network on a grid whose short side is 512 */
  grid(s) {
    const g = this.g,
      k = 512 / Math.min(s.w, s.h),
      W = Math.max(512, Math.round(s.w * k)),
      H = Math.max(512, Math.round(s.h * k)),
      t = this.tex(W, H, g.RGBA32F),
      f = this.fbo(t);
    this.run('grid', f, W, H, { edge: s.w1.edg2, bcol: s.w1.bc, k: [s.w / W, s.h / H], isize: [s.w, s.h] });
    const a = new Float32Array(W * H * 4);
    g.readPixels(0, 0, W, H, g.RGBA, g.FLOAT, a);
    g.deleteTexture(t);
    g.deleteFramebuffer(f);
    /* cut the scene at natural gaps between objects, so no object is ever split */
    const N = 96,
      H0 = new Float32Array(N);
    let lo = 1e9,
      hi = -1e9,
      c = 0;
    for (let i = 0; i < W * H; i++)
      if (a[i * 4 + 1] > 0) {
        const x = Math.log(a[i * 4 + 2] + 1e-6);
        if (x < lo) lo = x;
        if (x > hi) hi = x;
        c++;
      }
    if (c < 40) return { W, H, levels: [] };
    lo = Math.max(lo, hi - 5);
    const st = (hi - lo + 1e-6) / N;
    let tot = 0;
    for (let i = 0; i < W * H; i++)
      if (a[i * 4 + 1] > 0) {
        const v = a[i * 4 + 1] / a[i * 4 + 2];
        H0[Math.max(0, Math.min(N - 1, Math.floor((Math.log(a[i * 4 + 2] + 1e-6) - lo) / st)))] += v;
        tot += v;
      }
    const S = H0.map((_, i) => {
      let v = 0,
        w = 0;
      for (let k = -4; k <= 4; k++) {
        const q = i + k;
        if (q < 0 || q >= N) continue;
        const g = Math.exp((-k * k) / 5);
        v += H0[q] * g;
        w += g;
      }
      return v / w;
    });
    const cand = [];
    for (let i = 2; i < N - 2; i++) {
      if (S[i] > S[i - 1] || S[i] > S[i + 1]) continue;
      let l = 0,
        r = 0,
        ml = 0,
        mr = 0;
      for (let k = 0; k < N; k++) {
        if (k < i) {
          l = Math.max(l, S[k]);
          ml += H0[k];
        } else {
          r = Math.max(r, S[k]);
          mr += H0[k];
        }
      }
      if (Math.min(ml, mr) < tot * 0.015) continue;
      cand.push([i, ((Math.min(l, r) - S[i]) / (Math.min(l, r) + 1e-9)) * Math.sqrt(Math.min(ml, mr) / tot)]);
    }
    cand.sort((x, y) => y[1] - x[1]);
    const pick = [];
    for (const [i, q] of cand) {
      if (q < 0.02 || pick.length >= 4) break;
      if (pick.every((p) => Math.abs(p - i) * st > 0.22)) pick.push(i);
    }
    const cut = [Math.exp(lo) * 0.97, ...pick.sort((x, y) => x - y).map((i) => Math.exp(lo + (i + 0.5) * st))];
    const levels = cut
      .map((t) => {
        const m = new Uint8Array(W * H),
          o = new Uint8Array(W * H);
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const i = y * W + x,
              d = a[i * 4 + 3];
            let v = a[i * 4] > t;
            /* the inside of a standing object is unknown too; ground, which nears steadily downwards, is kept as context */
            if (!v && d > t) {
              const u = a[(Math.max(0, y - 7) * W + x) * 4 + 3],
                w = a[(Math.min(H - 1, y + 7) * W + x) * 4 + 3];
              v = (((w - u) / d) * H) / 14 < 0.9;
            }
            m[i] = v ? 1 : 0;
          }
        /* ground must reach up from the bottom of the frame unbroken; anything above a gap is an object */
        for (let x = 0; x < W; x++) {
          let g = true;
          for (let y = H - 1; y >= 0; y--) {
            const i = y * W + x,
              near = a[i * 4 + 3] > t;
            if (m[i] || !near) g = false;
            else if (!g) m[i] = 1;
          }
        }
        let n = 0;
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let v = 0;
            for (let j = -1; j <= 1 && !v; j++)
              for (let q = -1; q <= 1; q++) {
                const X = x + q,
                  Y = y + j;
                if (X >= 0 && Y >= 0 && X < W && Y < H && m[Y * W + X]) {
                  v = 1;
                  break;
                }
              }
            o[y * W + x] = v;
            n += v;
          }
        return { t, m: o, n };
      })
      .filter((l) => l.n);
    return { W, H, levels };
  }
  /* edge-true depth for picking and the scene histogram */
  readDepth(s) {
    const g = this.g,
      W = Math.min(960, s.w),
      H = Math.round((s.h * W) / s.w),
      t = this.tex(W, H, g.RGBA32F),
      f = this.fbo(t);
    if (!this.P.pick) {
      this.compile(
        'pick',
        HEAD +
          `uniform sampler2D d;uniform vec2 k;out vec4 o;void main(){o=vec4(texelFetch(d,ivec2(gl_FragCoord.xy*k),0).rg,0.,1.);}`,
      );
      this.link('pick');
    }
    this.run('pick', f, W, H, { d: s.raw, k: [s.w / W, s.h / H] });
    const a = new Float32Array(W * H * 4);
    g.readPixels(0, 0, W, H, g.RGBA, g.FLOAT, a);
    g.deleteTexture(t);
    g.deleteFramebuffer(f);
    const o = new Float32Array(W * H);
    for (let i = 0; i < o.length; i++) o[i] = a[i * 4];
    return { data: o, w: W, h: H };
  }
  remap(s, m) {
    const k = m.scale + '|' + m.dolly + '|' + m.zmin;
    if (s.mk === k) return;
    s.mk = k;
    s.dk = '';
    this.run('remap', s.fd, s.w, s.h, { dis: s.raw, ...m, lip: s.lip ?? Math.max(2, Math.min(s.w, s.h) * 0.022) });
    this.run('tile', s.f0, s.tw, s.th, { dis: s.dis, isize: [s.w, s.h], T: 16 });
  }
  dilate(s, o) {
    const k = o.K + '|' + o.foc;
    if (s.dk === k) return;
    s.dk = k;
    this.run('dilate', s.f1, s.tw, s.th, { til: s.t0, tsize: [s.tw, s.th], K: o.K, foc: o.foc, rmax: o.rmax });
  }
  target(w, h, hq = 1) {
    const g = this.g;
    if (this.tg && this.tg.w === w && this.tg.h === h && this.tg.hq === hq) return this.tg;
    this.free(this.tg);
    const T = [0, 1, 2, 3].map(() => this.tex(w, h, hq ? g.RGBA32F : g.RGBA16F)),
      R = this.tex(w, h, g.RGBA16F, 1),
      Q = this.tex(w, h, g.RGBA16F);
    return (this.tg = {
      w,
      h,
      hq,
      T: [...T, R, Q],
      R,
      Q,
      B: [this.fbo(T[0], T[1]), this.fbo(T[2], T[3]), this.fbo(R), this.fbo(Q)],
      i: 0,
    });
  }
  trace(s, t, o, frame, spp, q) {
    this.dilate(s, o);
    const i = t.i ^ 1,
      a = t.i * 2;
    this.run('trace', t.B[i], t.w, t.h, {
      tF: s.F,
      tB: s.Bk,
      tC: s.Ck,
      tI: s.img,
      dis: s.dis,
      til: s.t1,
      prev: t.T[a],
      prev2: t.T[a + 1],
      size: [s.w, s.h],
      lod: Math.max(0, Math.log2(o.px)),
      off: [0, 0],
      ...o,
      spp,
      frame,
      nmax: q ? 28 : 12,
      cap_: o.cap || 1e9,
      stepPx: Math.max(q ? 2 : 3, o.px * (q ? 1.5 : 2.2)),
    });
    t.i = i;
  }
  resolve(t, n) {
    const a = t.i * 2,
      b = t.T[a],
      s = t.T[a + 1];
    this.run('res', t.B[3], t.w, t.h, { tb: b, ts: s, tr: b, n, last: 0 });
    this.run('res', t.B[2], t.w, t.h, { tb: t.Q, ts: s, tr: b, n, last: 1 });
  }
  show(s, t, o, f, w, h, flip) {
    this.run('show', f, w, h, {
      acc: t.R,
      img: s.img,
      dis: s.dis,
      size: [s.w, s.h],
      lod: Math.max(0, Math.log2(o.px)),
      ...o,
      vH: h,
      flip: flip ? 1 : 0,
    });
  }
}
