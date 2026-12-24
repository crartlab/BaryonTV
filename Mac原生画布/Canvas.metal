#include <metal_stdlib>
using namespace metal;
struct Node { float4 rect; float4 flags; };
struct Camera {float4 view; float4 offset;};
struct V {float4 position [[position]];float2 uv;float2 size;float4 info;};
constant float2 corners[6]={float2(0,0),float2(1,0),float2(0,1),float2(1,0),float2(1,1),float2(0,1)};
float4 clip(float2 xy,constant Camera& c){return float4(xy/c.view.xy*float2(2,-2)+float2(-1,1),0,1);}
float2 at(Node n,constant Camera& c){return (n.rect.xy+c.offset.zw*n.flags.x)*c.view.z+c.offset.xy;}
vertex V background(uint id [[vertex_id]],constant Camera& c [[buffer(0)]]){
 V v;v.uv=corners[id]*c.view.xy;v.position=clip(v.uv,c);return v;
}
fragment float4 grid(V v [[stage_in]],constant Camera& c [[buffer(0)]]){
 float step=(c.view.w>0?22:26)*exp2(fract(log2(c.view.z)));float2 d=(fract((v.uv-c.offset.xy)/step+0.5)-0.5)*step;
 float l=1-smoothstep(.45,1.15,length(d));
 if(c.view.w>0)return float4(l*float3(.133,.165,.22),1);
 return float4(float3(.035,.043,.054)+l*float3(.10,.125,.15),1);
}
vertex V card(uint vID [[vertex_id]],uint inst [[instance_id]],constant Camera& c [[buffer(0)]],device const Node* nodes [[buffer(1)]],constant uint2& style [[buffer(3)]]){
 Node n=nodes[inst+style.x]; V v;v.uv=corners[vID];v.size=n.rect.zw*c.view.z;
 // The workspace overview passes hover; the standalone textured renderer passes its texture flag.
 v.position=clip(at(n,c)+v.size*v.uv,c);v.info=float4(n.flags.xy,c.view.w>0?n.flags.z:float(style.y),c.view.z);return v;
}
constant float3 colors[6]={float3(.80,.68,.44),float3(.41,.74,.68),float3(.43,.63,.91),float3(.73,.51,.79),float3(.55,.60,.90),float3(.79,.58,.42)};
fragment float4 tile(V v [[stage_in]],texture2d<float> tex [[texture(0)]]){
 constexpr sampler smp(coord::normalized,address::clamp_to_edge,filter::linear);
 float2 p=(v.uv-.5)*v.size;
 float r=min(8.0*v.info.w,min(v.size.x,v.size.y)*.22);
 float2 q=abs(p)-v.size*.5+r; float sdf=length(max(q,0.0))+min(max(q.x,q.y),0.0)-r;
 float aa=max(fwidth(sdf),.35);
 float3 col=colors[uint(v.info.y)];
 float3 fill=v.info.z>0.5?tex.sample(smp,v.uv).rgb:mix(float3(.095,.115,.15),col,.22);
 if(v.info.z<.5 && v.uv.y<.12)fill=mix(fill,col,.45);
 float border=1-smoothstep(-aa,aa,-sdf-(v.info.x>.5?2.2:.75));
 fill=mix(fill,v.info.x>.5?float3(.48,.75,1):mix(col,float3(.24),.54),border);
 return float4(fill,1-smoothstep(-aa,aa,sdf));
}
float2 cubic(float2 a,float2 b,float2 p,float2 q,float t){float v=1-t;return v*v*v*a+3*v*v*t*p+3*v*t*t*q+t*t*t*b;}
vertex V edge(uint k [[vertex_id]],uint i [[instance_id]],constant Camera& c [[buffer(0)]],device const Node* nodes [[buffer(1)]],device const uint2* links [[buffer(2)]]){
 uint2 e=links[i];Node src=nodes[e.x],dst=nodes[e.y];
 float2 a=at(src,c)+float2(src.rect.z,(src.rect.w+25)*.5)*c.view.z;
 float2 b=at(dst,c)+float2(0,(dst.rect.w+25)*.5)*c.view.z;
 float dx=max(44*c.view.z,abs(b.x-a.x)*.46);
 float2 p=a+float2(dx,0),q=b-float2(dx,0);
 float2 corner=corners[k%6];float t=(float(k/6)+corner.x)/24;
 float2 pt=cubic(a,b,p,q,t);float v=1-t;float2 tang=3*(v*v*(p-a)+2*v*t*(q-p)+t*t*(b-q));
 float2 normal=float2(-tang.y,tang.x)/max(length(tang),.001);float hot=max(max(src.flags.x,dst.flags.x),max(src.flags.z,dst.flags.z));
 V o;o.position=clip(pt+normal*(corner.y-.5)*(c.view.w>0?max(.65,c.view.z*(hot>0?2:1.45)):(hot>0?2.1:1.15)),c);o.info=float4(hot,c.view.w,0,0);return o;
}
fragment float4 ink(V v [[stage_in]]){if(v.info.y>0)return mix(float4(.278,.318,.396,1),float4(.455,.655,1,1),v.info.x);return mix(float4(.31,.38,.48,.64),float4(.50,.75,1,.96),v.info.x);}

fragment float4 overviewTile(V v [[stage_in]]){
 float3 base = mix(float3(.040,.052,.08),colors[uint(v.info.y)],.20);
 float2 inset=min(v.uv,1.-v.uv)*v.size;
 float pixel=max(fwidth(v.uv.x)*v.size.x,.001);
 float edge=min(.75,pixel);
 float border=1.-smoothstep(max(0.,edge-pixel*.5),edge+pixel*.5,min(inset.x,inset.y));
 float along=dot(v.uv,float2(.925,.495));
 float glint=1.-smoothstep(0.,.26,abs(along-.13));
 float blue=1.-smoothstep(0.,.24,abs(along-.82));
 float3 rim=float3(.15,.20,.28)+glint*float3(.37,.41,.41)+blue*float3(.22,.28,.32);
 rim+=v.info.z*float3(.06,.075,.09);
 rim=mix(rim,rim*.8+float3(.20,.31,.43),v.info.x);
 float rimOpacity=v.info.x>.5?.74:(v.info.z>.5?.52:.34);
 return float4(mix(base,rim,border*rimOpacity),1.);
}

// Cache arc length in document coordinates. Pan and zoom reuse this buffer.
kernel void sampleWires(device const Node* nodes [[buffer(0)]],
                        device const uint2* links [[buffer(1)]],
                        device float4* samples [[buffer(2)]],
                        constant uint& count [[buffer(3)]],
                        constant float2& displacement [[buffer(4)]],
                        uint linkID [[thread_position_in_grid]]) {
    uint2 link = links[linkID];
    Node from = nodes[link.x], to = nodes[link.y];
    float2 a = from.rect.xy + from.flags.x * displacement
             + float2(from.rect.z, (from.rect.w + 25) * .5);
    float2 b = to.rect.xy + to.flags.x * displacement + float2(0, (to.rect.w + 25) * .5);
    float2 handle = float2(max(44., abs(b.x - a.x) * .46), 0);
    uint start = linkID * count;
    float2 prev = a;
    float distance = 0;
    for (uint j = 0; j < count; ++j) {
        float t = float(j) / float(count - 1);
        float2 pos = cubic(a, b, a + handle, b - handle, t);
        distance += length(pos - prev);
        samples[start+j] = float4(pos, distance, 0);
        prev = pos;
    }
}

struct WireVertex {
    float4 position [[position]];
    float along;
    float across;
    float emphasized [[flat]];
    float total [[flat]];
};

vertex WireVertex dashedWire(uint vertexID [[vertex_id]], uint linkID [[instance_id]],
                             constant Camera& camera [[buffer(0)]], device const Node* nodes [[buffer(1)]],
                             device const uint2* links [[buffer(2)]], device const float4* samples [[buffer(3)]],
                             constant uint& count [[buffer(4)]]) {
    uint j = vertexID / 2, start = linkID * count;
    float4 s = samples[start+j];
    float2 delta = samples[start+min(j+1,count-1)].xy - samples[start+(j ? j-1 : 0)].xy;
    float2 normal = float2(-delta.y, delta.x) / max(length(delta), .00001);
    uint2 ends = links[linkID];
    float4 a = nodes[ends.x].flags, b = nodes[ends.y].flags;
    WireVertex v;
    v.emphasized = max(max(a.x, b.x), max(a.z, b.z));
    v.across = (vertexID % 2 ? 1. : -1.) * 1.65;
    v.along = s.z * camera.view.z;
    v.total = samples[start+count-1].z * camera.view.z;
    v.position = clip(s.xy * camera.view.z + camera.offset.xy + normal * v.across, camera);
    return v;
}

fragment float4 roundedDashes(WireVertex v [[stage_in]]) {
    const float pitch = 6.;
    float radius = mix(.48, .68, v.emphasized);
    // Round ends and anti-alias independently of the direction of the curve.
    float nearest = abs(fract(v.along / pitch + .5) - .5) * pitch;
    nearest = min(nearest, max(0., v.total - v.along));
    float sdf = length(float2(max(nearest - .95, 0.), v.across)) - radius;
    float aa = max(.12, fwidth(sdf) * .55);
    float coverage = 1. - smoothstep(-aa, aa, sdf);
    float3 color = mix(float3(.36,.42,.52), float3(.52,.71,1.), v.emphasized);
    return float4(color, coverage * mix(.83,.98,v.emphasized));
}
