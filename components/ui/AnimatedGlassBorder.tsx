import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  type SharedValue,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { Colors } from '@/constants/theme';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

type BorderIntensity = 'subtle' | 'hero';

interface AnimatedGlassBorderProps {
  borderRadius: number;
  duration?: number;
  enabled?: boolean;
  intensity?: BorderIntensity;
}

const INTENSITY = {
  subtle: {
    baseOpacity: 0.08,
    opacityScale: 0.58,
  },
  hero: {
    baseOpacity: 0.08,
    opacityScale: 1,
  },
} as const;

const COMET_LAYERS = [
  { lengthRatio: 0.28, strokeWidth: 7, opacity: 0.05, color: '#39D8FF' },
  { lengthRatio: 0.23, strokeWidth: 5.5, opacity: 0.09, color: '#45DCFF' },
  { lengthRatio: 0.19, strokeWidth: 4, opacity: 0.16, color: '#63E3FF' },
  { lengthRatio: 0.15, strokeWidth: 3, opacity: 0.28, color: '#8EEBFF' },
  { lengthRatio: 0.1, strokeWidth: 2, opacity: 0.85, color: '#D2F7FF' },
] as const;

const MAX_GLOW_STROKE_WIDTH = COMET_LAYERS[0].strokeWidth;

interface CometLayerProps {
  color: string;
  height: number;
  length: number;
  opacity: number;
  perimeter: number;
  radius: number;
  strokeWidth: number;
  travel: SharedValue<number>;
  width: number;
  x: number;
  y: number;
}

function CometLayer({
  color,
  height,
  length,
  opacity,
  perimeter,
  radius,
  strokeWidth,
  travel,
  width,
  x,
  y,
}: CometLayerProps) {
  const animatedProps = useAnimatedProps(() => ({
    // Center every dash on the same point instead of aligning their leading edges.
    strokeDashoffset: travel.value + length / 2,
  }));

  return (
    <AnimatedRect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={radius}
      ry={radius}
      fill="none"
      stroke={color}
      strokeOpacity={opacity}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={`${length} ${Math.max(1, perimeter - length)}`}
      animatedProps={animatedProps}
    />
  );
}

export function AnimatedGlassBorder({
  borderRadius,
  duration = 3400,
  enabled = true,
  intensity = 'subtle',
}: AnimatedGlassBorderProps) {
  const reduceMotion = useReducedMotion();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const offset = useSharedValue(0);
  const config = INTENSITY[intensity];

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) => {
      if (Math.round(current.width) === Math.round(width) && Math.round(current.height) === Math.round(height)) {
        return current;
      }
      return { width, height };
    });
  };

  const metrics = useMemo(() => {
    const width = Math.max(0, size.width);
    const height = Math.max(0, size.height);
    if (width < 4 || height < 4) return null;
    const inset = MAX_GLOW_STROKE_WIDTH / 2;
    const pathWidth = Math.max(0, width - inset * 2);
    const pathHeight = Math.max(0, height - inset * 2);
    if (pathWidth <= 0 || pathHeight <= 0) return null;

    const radius = Math.max(
      0,
      Math.min(borderRadius - inset, pathWidth / 2, pathHeight / 2),
    );
    const perimeter =
      2 * (pathWidth - 2 * radius) +
      2 * (pathHeight - 2 * radius) +
      2 * Math.PI * radius;

    return {
      width,
      height,
      inset,
      pathWidth,
      pathHeight,
      radius,
      perimeter,
    };
  }, [borderRadius, size.height, size.width]);

  useEffect(() => {
    if (!enabled || reduceMotion || !metrics) {
      cancelAnimation(offset);
      offset.value = 0;
      return undefined;
    }
    offset.value = 0;
    offset.value = withRepeat(
      withTiming(-metrics.perimeter, { duration, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(offset);
  }, [duration, enabled, metrics, offset, reduceMotion]);

  const shouldAnimate = enabled && !reduceMotion && metrics;

  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {metrics ? (
        <Svg width={metrics.width} height={metrics.height} style={StyleSheet.absoluteFill}>
          <Rect
            x={metrics.inset}
            y={metrics.inset}
            width={metrics.pathWidth}
            height={metrics.pathHeight}
            rx={metrics.radius}
            ry={metrics.radius}
            fill="none"
            stroke={Colors.primary}
            strokeOpacity={config.baseOpacity}
            strokeWidth={1}
            strokeLinejoin="round"
          />
          {shouldAnimate ? (
            <>
              {COMET_LAYERS.map((layer) => {
                const length = metrics.perimeter * layer.lengthRatio;
                return (
                  <CometLayer
                    key={layer.lengthRatio}
                    color={layer.color}
                    height={metrics.pathHeight}
                    length={length}
                    opacity={layer.opacity * config.opacityScale}
                    perimeter={metrics.perimeter}
                    radius={metrics.radius}
                    strokeWidth={layer.strokeWidth}
                    travel={offset}
                    width={metrics.pathWidth}
                    x={metrics.inset}
                    y={metrics.inset}
                  />
                );
              })}
            </>
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}
