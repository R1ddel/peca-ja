import React, { useMemo } from 'react';
import {
  Image,
  Platform,
  StyleSheet,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { theme } from '@/constants/theme';
import { useIsMobileLayout } from '@/utils/mobileLayout';

/** Banner em alta resolução (2172×724). */
export const BRAND_HERO_BANNER = require('../assets/images/home-header-banner.jpg');

function resolveBannerUri(source: unknown): string {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object' && 'uri' in source) {
    return String((source as { uri: string }).uri || '');
  }
  if (typeof source === 'number' && Platform.OS === 'web') {
    // Metro numeric asset id — Image resolve no nativo; no web o require já vira {uri}.
    return '';
  }
  return '';
}

type BrandHeroBackgroundProps = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  /** Bordas inferiores arredondadas (abas e headers de seção). */
  rounded?: boolean;
};

/**
 * Fundo verde institucional com a arte do motoboy.
 * No web, Image do RN fica opacity:0 sem fade-in — usa background-image.
 */
export function BrandHeroBackground({
  children,
  style,
  imageStyle,
  rounded = true,
}: BrandHeroBackgroundProps) {
  const isMobile = useIsMobileLayout();
  const bannerUri = useMemo(() => resolveBannerUri(BRAND_HERO_BANNER), []);

  const webBgStyle =
    Platform.OS === 'web' && bannerUri
      ? ({
          backgroundImage: `url("${bannerUri}")`,
          backgroundSize: 'cover',
          backgroundPosition: isMobile ? '72% 42%' : '58% 40%',
          backgroundRepeat: 'no-repeat',
        } as ViewStyle)
      : null;

  return (
    <View style={[styles.base, rounded && styles.rounded, style]}>
      {webBgStyle ? (
        <View
          pointerEvents="none"
          style={[
            styles.imageBase,
            rounded && styles.rounded,
            webBgStyle,
            imageStyle as StyleProp<ViewStyle>,
          ]}
        />
      ) : (
        <Image
          source={BRAND_HERO_BANNER}
          style={[
            styles.imageBase,
            isMobile ? styles.imageMobile : styles.imageDesktop,
            rounded && styles.rounded,
            imageStyle,
            styles.imageVisible,
          ]}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      )}
      <View style={styles.content} pointerEvents="box-none">
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: theme.colors.primary,
    overflow: 'hidden',
    position: 'relative',
  },
  rounded: {
    borderBottomLeftRadius: theme.radius.xl,
    borderBottomRightRadius: theme.radius.xl,
  },
  imageBase: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  imageVisible: {
    opacity: 1,
  },
  imageDesktop: {
    width: '118%',
    height: '165%',
    top: -108,
    left: -28,
  },
  imageMobile: {
    width: '168%',
    height: '152%',
    top: -58,
    left: '-48%',
  },
  content: {
    position: 'relative',
    zIndex: 1,
  },
});
