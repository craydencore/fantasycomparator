/**
 * @file ThreeSkinShader.js
 * Shaders GLSL Space-Warp C2 (difféomorphisme fût/gland/prépuce + courbures G/D et H/B),
 * carnations PBR/SSS (w/s/b), Mode Physique ON/OFF, drapé pendulaire flasque et Superposition X-Ray Fresnel.
 */

import * as THREE from '../../../vendor/three/build/three.module.js';

export const SKIN_TONES = {
  w: {
    label: 'Clair',
    skin: new THREE.Color('#e8b89a'),
    glans: new THREE.Color('#cf7672'),
    vein: new THREE.Color('#6b7b9e'),
    blendMode: 0.0,
  },
  s: {
    label: 'Hâlé',
    skin: new THREE.Color('#b67852'),
    glans: new THREE.Color('#9e554d'),
    vein: new THREE.Color('#524c58'),
    blendMode: 0.88,
  },
  b: {
    label: 'Foncé',
    skin: new THREE.Color('#4d2c1e'),
    glans: new THREE.Color('#633332'),
    vein: new THREE.Color('#2b2024'),
    blendMode: 0.92,
  },
};

/**
 * Miroir JavaScript exact de l'intégrale GLSL à 12 pas pour positionner des accessoires (mètre ruban).
 */
export function computeSpinePointAndTangent(
  s,
  curLenM,
  smoothT,
  erectRad,
  latCurveRad,
  vertCurveRad,
  physics = 1.0,
  flaccidArchM = 0.036
) {
  const ds = s / 12;
  const spinePos = new THREE.Vector3();
  const invLen = 1 / Math.max(0.008, curLenM);
  const phys = THREE.MathUtils.clamp(physics, 0, 1);
  const rigidity = Math.pow(THREE.MathUtils.clamp(smoothT, 0, 1), 1.75);
  const invArch = 1 / Math.max(0.022, flaccidArchM);
  const lenGrav = THREE.MathUtils.smoothstep(curLenM, 0.025, 0.068);
  const longTip = THREE.MathUtils.smoothstep(curLenM, 0.070, 0.125);
  const hangTarget = (-1.57 - 0.06 * THREE.MathUtils.clamp((curLenM - 0.070) / 0.080, 0, 1)) * lenGrav;

  const evalDir = (arcS) => {
    if (phys <= 0.0001) {
      return new THREE.Vector3(0, 0, 1);
    }
    const uC = THREE.MathUtils.clamp(arcS * invLen, 0, 1.15);
    const x = Math.max(0, arcS) * invArch;
    const drape = 1.0 - Math.exp(-2.45 * x);
    const tipT = THREE.MathUtils.clamp((uC - 0.60) / 0.40, 0, 1);
    const tipDroop = -0.11 * longTip * tipT * tipT;
    const fAng = Math.max(-1.72, hangTarget * drape + tipDroop);
    const curveContrib = vertCurveRad * (1.25 * uC);
    const eAng = erectRad + curveContrib;
    const th = phys * THREE.MathUtils.lerp(fAng, eAng, rigidity);
    const ph = phys * latCurveRad * (1.25 * uC) * rigidity;
    return new THREE.Vector3(
      Math.sin(ph) * Math.cos(th),
      Math.sin(th),
      Math.cos(ph) * Math.cos(th)
    ).normalize();
  };

  for (let i = 0; i < 12; i++) {
    const segS = s * (i + 0.5) / 12;
    spinePos.addScaledVector(evalDir(segS), ds);
  }

  return {
    position: spinePos,
    tangent: evalDir(s),
  };
}

/**
 * Injecte le difféomorphisme spatial continu post-morph / post-skinning dans un vertex shader.
 * @param {Object} shader
 * @param {Object} warpUniforms
 * @param {{updateNormal: boolean, updateVNormal: boolean}} opts
 */
export function injectSpaceWarpVertex(shader, warpUniforms, opts = { updateNormal: true, updateVNormal: false }) {
  Object.assign(shader.uniforms, warpUniforms);

  shader.vertexShader = shader.vertexShader.replace(
    '#include <common>',
    `#include <common>
    attribute float aPenisWeight;
    uniform float uRScale;
    uniform float uHeadX;
    uniform float uShaftAx;
    uniform float uGlansAx;
    uniform float uTotalLenM;
    uniform float uSmoothArousal;
    uniform float uErectRad;
    uniform float uLatCurveRad;
    uniform float uVertCurveRad;
    uniform float uGlansCenterY;
    uniform float uPhysics;
    uniform float uFlaccidArchM;
    uniform float uTaper;
    uniform float uRootR;
    `
  );

  const normalUpdateGlsl = opts.updateNormal
    ? `
      vec3 n0 = objectNormal;
      float safeRz = max(0.05, Rz);
      float safeAz = max(0.002, Az);
      vec3 nLoc = normalize(vec3(
        (n0.x / safeRz) * safeAz,
        (n0.y / safeRz) * safeAz,
        n0.z - (n0.x * p0.x * dRdz + n0.y * (p0.y - cy) * dRdz) / safeRz
      ));
      vec3 warpedNorm = normalize(nLoc.x * Ex + nLoc.y * Ey + nLoc.z * T);
      objectNormal = normalize(mix(n0, warpedNorm, effWeight));
      transformedNormal = normalize(normalMatrix * objectNormal);
      ${opts.updateVNormal ? '#ifndef FLAT_SHADED\n vNormal = normalize(transformedNormal);\n#endif' : ''}
    `
    : '';

  shader.vertexShader = shader.vertexShader.replace(
    '#include <skinning_vertex>',
    `#include <skinning_vertex>
    if (aPenisWeight > 0.0001) {
      // Protège le bas sphérique du scrotum à forte circonférence sans couper la jonction haute (pas de bourrelet)
      float lowerScrotum = 1.0 - smoothstep(-0.042, -0.018, position.y);
      float effWeight = aPenisWeight * (1.0 - lowerScrotum * (1.0 - smoothstep(0.25, 0.90, aPenisWeight)));
      vec3 p0 = transformed;
      float z = p0.z;

      // 1) Échelle radiale C2 (fût -> sillon coronal diagonal anatomique -> gland)
      float zCorona = z + 0.36 * p0.y;
      float tRad = clamp((zCorona - 0.124) / 0.012, 0.0, 1.0);
      float gRad = tRad * tRad * tRad * (tRad * (tRad * 6.0 - 15.0) + 10.0);
      float dgRad = (zCorona > 0.124 && zCorona < 0.136) ? (30.0 * tRad * tRad * (tRad - 1.0) * (tRad - 1.0) / 0.012) : 0.0;

      // Adoucissement continu à la racine pubienne (z in -12..32mm) + conicité continue jusqu'au gland
      float tBase = clamp((z + 0.012) / 0.044, 0.0, 1.0);
      float baseBlend = tBase * tBase * (3.0 - 2.0 * tBase);
      float dBaseDz = (z > -0.012 && z < 0.032) ? (6.0 * tBase * (1.0 - tBase) / 0.044) : 0.0;
      float rRoot = clamp(mix(1.0, uRScale, 0.55), 0.72, 1.55);
      float taperMult = mix(1.0, clamp(1.0 + uTaper * (0.45 - clamp(z / 0.125, 0.0, 1.0)), 0.65, 1.40), baseBlend);
      float rBase = mix(rRoot, uRScale * taperMult, baseBlend);
      float headMult = mix(1.0, uHeadX, gRad);
      float Rz = rBase * headMult;
      float dRdz = (uRScale * taperMult - rRoot) * dBaseDz * headMult + rBase * (uHeadX - 1.0) * dgRad;

      float cy = uGlansCenterY;
      float softness = (1.0 - clamp(uSmoothArousal, 0.0, 1.0)) * uPhysics * baseBlend;
      float xw = Rz * p0.x * (1.0 + 0.038 * softness);
      float yRaw = mix(rBase * p0.y, rBase * (cy + (p0.y - cy) * headMult), gRad);
      float yw = yRaw * (1.0 - 0.042 * softness);

      // 2) Élongation axiale C2 strictement monotone s(z)
      float rootR = max(0.006, uRootR);
      float shaftOffset = (1.0 - uShaftAx) * 0.25 * rootR;
      float s;
      float Az;
      if (z <= 0.0) {
        s = z;
        Az = 1.0;
      } else if (z < rootR) {
        float ur = z / rootR;
        float omt = 1.0 - ur;
        float omt2 = omt * omt;
        s = uShaftAx * z + (1.0 - uShaftAx) * 0.25 * rootR * (1.0 - omt2 * omt2);
        Az = uShaftAx + (1.0 - uShaftAx) * omt2 * omt;
      } else if (z < 0.118) {
        s = shaftOffset + uShaftAx * z;
        Az = uShaftAx;
      } else if (z < 0.131) {
        float u = (z - 0.118) / 0.013;
        s = shaftOffset + uShaftAx * z + (uGlansAx - uShaftAx) * 0.013 * (u * u * u * (1.0 - 0.5 * u));
        Az = mix(uShaftAx, uGlansAx, u * u * (3.0 - 2.0 * u));
      } else {
        s = shaftOffset + uShaftAx * 0.1245 + uGlansAx * (z - 0.1245);
        Az = uGlansAx;
      }

      // 3) Intégration à 12 pas le long de la courbe 3D (courbures uniquement en érection, 0° au repos)
      float rigidity = pow(clamp(uSmoothArousal, 0.0, 1.0), 1.75);
      float lenGrav = smoothstep(0.025, 0.068, uTotalLenM);
      float longTip = smoothstep(0.070, 0.125, uTotalLenM);
      float hangTarget = (-1.57 - 0.06 * clamp((uTotalLenM - 0.070) / 0.080, 0.0, 1.0)) * lenGrav;
      float invArch = 1.0 / max(0.022, uFlaccidArchM);
      vec3 spinePos = vec3(0.0);
      if (s > 0.0) {
        if (uPhysics <= 0.0001) {
          spinePos = vec3(0.0, 0.0, s);
        } else {
          float ds = s / 12.0;
          for (int i = 0; i < 12; i++) {
            float segS = s * (float(i) + 0.5) / 12.0;
            float uC = clamp(segS / max(0.008, uTotalLenM), 0.0, 1.15);
            float x = max(0.0, segS) * invArch;
            float drape = 1.0 - exp(-2.45 * x);
            float tipT = clamp((uC - 0.60) / 0.40, 0.0, 1.0);
            float tipDroop = -0.11 * longTip * tipT * tipT;
            float fAng = max(-1.72, hangTarget * drape + tipDroop);
            float curveContrib = uVertCurveRad * (1.25 * uC);
            float eAng = uErectRad + curveContrib;
            float th = uPhysics * mix(fAng, eAng, rigidity);
            float ph = uPhysics * uLatCurveRad * (1.25 * uC) * rigidity;
            vec3 tStep = normalize(vec3(sin(ph) * cos(th), sin(th), cos(ph) * cos(th)));
            spinePos += tStep * ds;
          }
        }
      } else {
        spinePos = vec3(0.0, 0.0, s);
      }

      // 4) Repère orthonormé sans torsion (Rodrigues de +Z vers T)
      float sEnd = max(0.0, s);
      float uEnd = clamp(sEnd / max(0.008, uTotalLenM), 0.0, 1.15);
      float xE = sEnd * invArch;
      float drapeE = 1.0 - exp(-2.45 * xE);
      float tipTE = clamp((uEnd - 0.60) / 0.40, 0.0, 1.0);
      float tipDroopE = -0.11 * longTip * tipTE * tipTE;
      float fAngE = max(-1.72, hangTarget * drapeE + tipDroopE);
      float curveContribE = uVertCurveRad * (1.25 * uEnd);
      float eAngE = uErectRad + curveContribE;
      float thE = uPhysics * mix(fAngE, eAngE, rigidity);
      float phE = uPhysics * uLatCurveRad * (1.25 * uEnd) * rigidity;
      vec3 T = normalize(vec3(sin(phE) * cos(thE), sin(thE), cos(phE) * cos(thE)));
      float inv1pTz = 1.0 / max(0.05, 1.0 + T.z);
      vec3 Ex = vec3(1.0 - T.x * T.x * inv1pTz, -T.x * T.y * inv1pTz, -T.x);
      vec3 Ey = vec3(-T.x * T.y * inv1pTz, 1.0 - T.y * T.y * inv1pTz, -T.y);

      vec3 warpedPos = spinePos + xw * Ex + yw * Ey;
      transformed = mix(p0, warpedPos, effWeight);
      ${normalUpdateGlsl}
    }
    `
  );
}

/**
 * Construit les 3 matériaux d'un acteur 3D (peau PBR+SSS, Ghost X-Ray Fresnel, Depth shadow).
 */
export function createActorMaterials(origMat, masksTex, ghostColor, glansCenterYMm) {
  const warpUniforms = {
    uRScale: { value: 1.0 },
    uHeadX: { value: 1.0 },
    uShaftAx: { value: 1.0 },
    uGlansAx: { value: 1.0 },
    uTotalLenM: { value: 0.152 },
    uSmoothArousal: { value: 1.0 },
    uErectRad: { value: 0.0 },
    uLatCurveRad: { value: 0.0 },
    uVertCurveRad: { value: 0.0 },
    uGlansCenterY: { value: glansCenterYMm / 1000 },
    uPhysics: { value: 1.0 },
    uFlaccidArchM: { value: 0.058 },
    uTaper: { value: 0.0 },
    uRootR: { value: 0.022 },
  };

  const neutralNormData = new Uint8Array([128, 128, 255, 255]);
  const fallbackNormTex = new THREE.DataTexture(neutralNormData, 1, 1, THREE.RGBAFormat);
  fallbackNormTex.needsUpdate = true;

  const skinUniforms = {
    ...warpUniforms,
    uMasksMap: { value: masksTex },
    uVeinNormalMap: { value: fallbackNormTex },
    uGlansNormalMap: { value: fallbackNormTex },
    uVeinNormStrength: { value: 0.85 },
    uGlansDetailStrength: { value: 0.75 },
    uSkinColor: { value: SKIN_TONES.w.skin.clone() },
    uGlansColor: { value: SKIN_TONES.w.glans.clone() },
    uVeinColor: { value: SKIN_TONES.w.vein.clone() },
    uRecolorMix: { value: 0.0 },
    uVeins: { value: 0.65 },
    uSssStrength: { value: 0.42 },
    uCircumcised: { value: 0.0 },
  };

  const skinMaterial = new THREE.MeshPhysicalMaterial({
    map: origMat.map,
    normalMap: origMat.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: origMat.roughnessMap,
    roughness: 0.65,
    metalness: 0.0,
    sheen: 0.25,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0xffd7cc),
    clearcoat: 0.14,
    clearcoatRoughness: 0.38,
  });

  skinMaterial.customProgramCacheKey = () => 'penis_skin_warp_v15';
  skinMaterial.onBeforeCompile = (shader) => {
    injectSpaceWarpVertex(shader, skinUniforms, { updateNormal: true, updateVNormal: true });
    Object.assign(shader.uniforms, skinUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vRestZ;
        `
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vRestZ = position.z;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uMasksMap;
        uniform sampler2D uVeinNormalMap;
        uniform sampler2D uGlansNormalMap;
        uniform float uVeinNormStrength;
        uniform float uGlansDetailStrength;
        uniform vec3 uSkinColor;
        uniform vec3 uGlansColor;
        uniform vec3 uVeinColor;
        uniform float uRecolorMix;
        uniform float uVeins;
        uniform float uSssStrength;
        uniform float uCircumcised;
        varying float vRestZ;
        `
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 maskSample = texture2D(uMasksMap, vMapUv).rgb;
        float glansMask = smoothstep(0.15, 0.85, maskSample.r);
        float veinMask = maskSample.g;

        vec3 baseRef = vec3(0.52, 0.31, 0.23);
        vec3 detailRatio = clamp(diffuseColor.rgb / baseRef, vec3(0.42), vec3(1.48));
        vec3 targetTone = mix(uSkinColor, uGlansColor, glansMask);
        vec3 recolored = targetTone * detailRatio;
        diffuseColor.rgb = mix(diffuseColor.rgb, recolored, uRecolorMix);

        // Pas de teinte diffuse sur les veines (le relief est géré par normalScale et roughnessFactor)

        if (uCircumcised > 0.001) {
          float scarBand = exp(-pow((vRestZ - 0.1185) / 0.0028, 2.0)) * (1.0 - glansMask);
          vec3 scarTint = mix(diffuseColor.rgb, (uSkinColor * 1.08 + uGlansColor * 0.12) * detailRatio, 0.28);
          diffuseColor.rgb = mix(diffuseColor.rgb, scarTint, scarBand * uCircumcised);
          // Gland légèrement moins rouge/humide (kératinisé) lorsque circoncis
          diffuseColor.rgb = mix(diffuseColor.rgb, uSkinColor * detailRatio, 0.16 * glansMask * uCircumcised);
        }
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          vec3 veinN = texture2D( uVeinNormalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          vec3 glansN = texture2D( uGlansNormalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          mapN.xy = mapN.xy * normalScale + veinN.xy * uVeinNormStrength + glansN.xy * uGlansDetailStrength;
          normal = normalize( tbn * mapN );
        #else
          #include <normal_fragment_maps>
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec3 rMask = texture2D(uMasksMap, vMapUv).rgb;
        float rGlans = smoothstep(0.15, 0.85, rMask.r);
        float rVein = smoothstep(0.05, 0.78, rMask.g);
        roughnessFactor *= mix(1.02, 0.66, rGlans) * mix(1.0, 0.72, rVein * uVeins * (1.0 - rGlans));
        roughnessFactor *= mix(1.0, 1.24, rGlans * uCircumcised);
        `
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 sMask = texture2D(uMasksMap, vMapUv).rgb;
        float sGlans = smoothstep(0.15, 0.85, sMask.r);
        float ndv = saturate(dot(geometryNormal, geometryViewDir));
        float rim = pow(1.0 - ndv, 2.2);
        vec3 sssTint = vec3(0.88, 0.23, 0.14) * diffuseColor.rgb * uSssStrength * (0.65 + 0.75 * sGlans);
        reflectedLight.indirectDiffuse += sssTint * (0.35 + 0.65 * rim);
        `
      );
  };

  const ghostUniforms = {
    ...warpUniforms,
    uGhostTint: { value: ghostColor },
  };
  const ghostMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 1.0,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  ghostMaterial.customProgramCacheKey = () => 'penis_ghost_xray_warp_v13';
  ghostMaterial.onBeforeCompile = (shader) => {
    injectSpaceWarpVertex(shader, ghostUniforms, { updateNormal: true, updateVNormal: false });
    Object.assign(shader.uniforms, ghostUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGhostNormal;
        varying vec3 vGhostViewDir;
        `
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #if defined( USE_ENVMAP ) || defined( USE_SKINNING )
          vGhostNormal = normalize( transformedNormal );
        #else
          vGhostNormal = normalize( normalMatrix * normal );
        #endif
        vGhostViewDir = normalize( -mvPosition.xyz );
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uGhostTint;
        varying vec3 vGhostNormal;
        varying vec3 vGhostViewDir;
        `
      )
      .replace(
        '#include <opaque_fragment>',
        `
        float gNdv = abs( dot( normalize( vGhostNormal ), normalize( vGhostViewDir ) ) );
        float fresnel = pow( 1.0 - clamp( gNdv, 0.0, 1.0 ), 2.2 );
        vec3 ghostCol = mix( uGhostTint * 0.65, uGhostTint * 1.35 + vec3(0.18), fresnel );
        gl_FragColor = vec4( ghostCol, 0.06 + 0.76 * fresnel );
        `
      );
  };

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  depthMaterial.customProgramCacheKey = () => 'penis_depth_warp_v11';
  depthMaterial.onBeforeCompile = (shader) => {
    injectSpaceWarpVertex(shader, warpUniforms, { updateNormal: false, updateVNormal: false });
  };

  return {
    skinMaterial,
    ghostMaterial,
    depthMaterial,
    warpUniforms,
    skinUniforms,
  };
}
