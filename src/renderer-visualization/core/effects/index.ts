import type { IVisualizationEffect } from "../types.ts";
import { createBarsEffect } from "./bars.ts";
import { createOscilloscopeEffect } from "./oscilloscope.ts";
import { createSpectrumEffect } from "./spectrum.ts";
import { createParticleEffect } from "./particle.ts";
import { createGeometryEffect } from "./geometry.ts";
import { createFluidEffect } from "./fluid.ts";
import { createBatteryEffect } from "./battery.ts";
import { createFireworksEffect } from "./fireworks.ts";
import { createWireframeEffect } from "./wireframe.ts";
import { createSceneryEffect } from "./scenery.ts";
import { createPulseEffect } from "./pulse.ts";
import { createTunnelEffect } from "./tunnel.ts";
import { createKaleidoEffect } from "./kaleido.ts";
import { createRibbonEffect } from "./ribbon.ts";
import { createAuroraEffect } from "./aurora.ts";
import { createRaysEffect } from "./rays.ts";
import { createRippleEffect } from "./ripple.ts";
import { createNeonTunnelEffect } from "./neonTunnel.ts";
import { createSilkEffect } from "./silk.ts";
import { createStarburstEffect } from "./starburst.ts";
import { createRadialSpectrumEffect } from "./radialSpectrum.ts";
import { createWaveRibbonEffect } from "./waveRibbon.ts";
import { createSpectrumFallsEffect } from "./spectrumFalls.ts";
import { createRosePatternEffect } from "./rosePattern.ts";
import { createPhaseLissajousEffect } from "./phaseLissajous.ts";
import { createSpectrumCityEffect } from "./spectrumCity.ts";
import { createBeatGridEffect } from "./beatGrid.ts";
import { createLiquidSurfaceEffect } from "./liquidSurface.ts";
import { createOrbitRingsEffect } from "./orbitRings.ts";
import { createHarmonicRingsEffect } from "./harmonicRings.ts";
import { createPitchTrailsEffect } from "./pitchTrails.ts";
import { createSpectrumSphereEffect } from "./spectrumSphere.ts";

/**
 * 效果注册表：id → 工厂函数。
 *
 * 新增第 9 个效果只能改一个效果文件 + 这里加一行。
 */
export const effectRegistry: Record<string, () => IVisualizationEffect> = {
    // 条形与波浪组
    bars: createBarsEffect,
    oscilloscope: createOscilloscopeEffect,
    spectrum: createSpectrumEffect,
    // 魔幻组
    particle: createParticleEffect,
    geometry: createGeometryEffect,
    fluid: createFluidEffect,
    // 其他组
    battery: createBatteryEffect,
    fireworks: createFireworksEffect,
    // 线框组
    wireframe: createWireframeEffect,
    scenery: createSceneryEffect,
    // 冲击组：都以节拍驱动的亮度/尺度/位置冲击为核心
    pulse: createPulseEffect,
    tunnel: createTunnelEffect,
    kaleido: createKaleidoEffect,
    ribbon: createRibbonEffect,
    aurora: createAuroraEffect,
    rays: createRaysEffect,
    // 律动组：以「水的形态」和「反馈管线」为语言的一组
    ripple: createRippleEffect,
    neonTunnel: createNeonTunnelEffect,
    silk: createSilkEffect,
    starburst: createStarburstEffect,
    radialSpectrum: createRadialSpectrumEffect,
    waveRibbon: createWaveRibbonEffect,
    // 旋律组：形态由「音乐在说什么」决定，而不只是「有多响」
    spectrumFalls: createSpectrumFallsEffect,
    rosePattern: createRosePatternEffect,
    phaseLissajous: createPhaseLissajousEffect,
    spectrumCity: createSpectrumCityEffect,
    beatGrid: createBeatGridEffect,
    liquidSurface: createLiquidSurfaceEffect,
    orbitRings: createOrbitRingsEffect,
    harmonicRings: createHarmonicRingsEffect,
    pitchTrails: createPitchTrailsEffect,
    spectrumSphere: createSpectrumSphereEffect,
};

/** 所有效果的 id（顺序即设置页里的展示顺序） */
export const effectIds = Object.keys(effectRegistry);
