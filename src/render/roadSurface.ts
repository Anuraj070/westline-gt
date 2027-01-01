import * as THREE from 'three';
import { ROAD_HALF_WIDTH, TUNNEL_START_S, TUNNEL_END_S } from '../config/trackData.ts';
import type { RacingLinePoint } from '../ai/racingLine.ts';
import type { TrackModel, TrackSample } from '../track/trackModel.ts';

// Match the rendered road ribbon, including its banking. Keep the simulation's
// coordinate frame untouched so saved ghosts and network poses still line up.
export function pavementNormal(sample: Pick<TrackSample, 'right' | 'tangent'>, out = new THREE.Vector3()) {
  return out.crossVectors(sample.right, sample.tangent).normalize();
}

export function buildRoadProfile(track: TrackModel, racingLine: RacingLinePoint[]) {
  // Both vertices in a cross-section share a racing line and a rain exposure.
  // Fade the film across each portal instead of reflecting the sky indoors.
  const profile = new Float32Array((track.count + 1) * 4);
  for (let i = 0; i <= track.count; i++) {
    const k = i % track.count;
    const line = 0.5 + racingLine[k].offset / (2 * ROAD_HALF_WIDTH);
    const distance = track.samples[k].s;
    const outside = Math.max(TUNNEL_START_S - distance, distance - TUNNEL_END_S);
    const exposure = THREE.MathUtils.smoothstep(outside, -6, 12);
    profile.set([line, exposure, line, exposure], i * 4);
  }
  return new THREE.BufferAttribute(profile, 2);
}

interface RoadUniforms {
  grain: THREE.IUniform<THREE.Texture>;
  tread: THREE.IUniform<THREE.Texture>;
  tMirror: THREE.IUniform<THREE.Texture>;
  reflectMatrix: THREE.IUniform<THREE.Matrix4>;
  film: THREE.IUniform<number>;
  mirrorEnabled: THREE.IUniform<number>;
  night: THREE.IUniform<number>;
  lightweight: THREE.IUniform<number>;
}

export function shadePavement(road: THREE.MeshStandardMaterial, uniforms: RoadUniforms) {
  road.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      /* glsl */ `
      attribute vec2 roadProfile;
      varying vec2 profile;
      varying vec4 reflected;
      uniform mat4 reflectMatrix;
    ` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        /* glsl */ `
      #include <project_vertex>
      reflected = reflectMatrix * modelMatrix * vec4(transformed, 1.);
      profile = roadProfile;
    `,
      );
    shader.fragmentShader =
      /* glsl */ `
      varying vec2 profile;
      varying vec4 reflected;
      uniform sampler2D grain, tread, tMirror;
      uniform float film, mirrorEnabled, night, lightweight;
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
        #include <map_fragment>
        // Two scales of drainage noise in road space. The driven line dries
        // first, while shallow puddles linger outside the wheel paths.
        vec2 uvRoad = vMapUv;
        float bed = texture2D(grain,uvRoad*vec2(.012,.008)).r;
        float basin = texture2D(grain,uvRoad*vec2(.048,.027)).r;
        float grit = texture2D(grain,uvRoad*vec2(.51,.32)).r;
        float rubber = texture2D(grain,uvRoad*vec2(1.3,.018)).r;
        float deposits = texture2D(tread,vec2(uvRoad.x+.016*sin(uvRoad.y*.68),uvRoad.y*.34)).r;
        float lineDist = abs(uvRoad.x-profile.x);
        float tyrePath = 1.-smoothstep(.012,.069,abs(lineDist-.061));
        float worn = .36*tyrePath+.64*(1.-smoothstep(.04,.21,lineDist));
        float shoulder = 1.-smoothstep(.01,.19,min(uvRoad.x,1.-uvRoad.x));
        float water = film * profile.y;
        float pool = smoothstep(.48,.74,.57*bed+.31*basin+.12*grit+.12*shoulder-.22*worn);
        float slick = water*(.47+.53*pool-.19*tyrePath);
        float seam = smoothstep(.0004,.002,abs(uvRoad.x-.502));
        float aggregate = .68+.14*rubber+.19*grit+.19*basin+.12*bed;
        diffuseColor.rgb *= aggregate*mix(.72,1.,seam)*(.47+.53*deposits);
        diffuseColor.rgb *= (1.-worn*(.12+.17*rubber))*(1.-.58*slick);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor-.07*worn,.105+.08*grit,slick);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
        // Skip the three height samples on the performance preset. Retain
        // the road's geometric normal and environment lighting on wet bends.
        if(lightweight<.5) {
          #include <normal_fragment_maps>
        }
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float grazing = 1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
        float fresnel = grazing*grazing*grazing;
        vec3 lamps = mix(vec3(.008,.28,.68),vec3(.76,.016,.09),smoothstep(.2,.8,uvRoad.x));
        outgoingLight += night*lamps*shoulder*(.063+.16*max(0.,cos(uvRoad.y*2.51)))*(.35+grit);
        if(mirrorEnabled>.5 && reflected.w>0. && reflected.w<72.){
          vec2 coord = reflected.xy/reflected.w*.5+.5;
          vec2 edge = min(coord,1.-coord);
          float mask = smoothstep(.0,.045,min(edge.x,edge.y))*(1.-smoothstep(24.,72.,reflected.w));
          vec2 blur = vec2(grit-.5,rubber-.5)*vec2(.011,.065)*(1.-.74*slick);
          vec3 bounce = texture2D(tMirror,coord+blur).rgb + texture2D(tMirror,coord-blur).rgb;
          bounce = bounce*.25 + texture2D(tMirror,coord+blur*.18).rgb*.5;
          float amount = mix(night*.075,.075+.28*pool+.36*fresnel,water);
          outgoingLight = mix(outgoingLight,bounce,mask*amount*(1.-.29*tyrePath));
        }
        #include <opaque_fragment>
      `,
        );
  };
}
