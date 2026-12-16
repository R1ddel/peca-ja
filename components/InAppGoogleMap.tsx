/**
 * Google Maps embutido no Peça Já (iframe).
 * Mesmo visual do Maps, sem abrir app externo.
 */
import React, { createElement, useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/constants/theme';
import {
  googleMapsEmbedDirectionsUrl,
  googleMapsEmbedUrl,
  type MapPoint,
} from '@/utils/googleMapsEmbed';

type Props = {
  center: MapPoint;
  label?: string;
  cityLabel?: string;
  height?: number;
  loading?: boolean;
  error?: string | null;
  /** Se informado, mostra rota center → destination no Maps */
  destination?: MapPoint | null;
  destinationLabel?: string;
  onRefresh?: () => void;
  /** @deprecated Mantido por compat — não abre app externo. */
  preferWazeNav?: boolean;
};

export function InAppGoogleMap({
  center,
  label = 'Você',
  cityLabel,
  height = 280,
  loading = false,
  error = null,
  destination = null,
  destinationLabel = 'Destino',
  onRefresh,
}: Props) {
  const src = useMemo(() => {
    if (destination) {
      return googleMapsEmbedDirectionsUrl(center, destination, {
        label: destinationLabel,
        zoom: 15,
      });
    }
    return googleMapsEmbedUrl(center, { zoom: 16, label });
  }, [center, destination, destinationLabel, label]);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="map" size={16} color={theme.colors.primary} />
          <Text style={styles.title} numberOfLines={1}>
            {cityLabel || label}
          </Text>
        </View>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>Maps · Peça Já</Text>
        </View>
        {onRefresh ? (
          <TouchableOpacity onPress={onRefresh} hitSlop={10} activeOpacity={0.7}>
            <Ionicons name="refresh" size={18} color={theme.colors.primary} />
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={[styles.mapBox, { height }]}>
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={theme.colors.primary} />
            <Text style={styles.muted}>Carregando mapa…</Text>
          </View>
        ) : error ? (
          <View style={styles.centerBox}>
            <Ionicons name="warning-outline" size={28} color={theme.colors.textMuted} />
            <Text style={styles.muted}>{error}</Text>
          </View>
        ) : (
          createElement('iframe', {
            title: 'Google Maps · Peça Já',
            src,
            allow: 'geolocation; fullscreen; accelerometer',
            allowFullScreen: true,
            referrerPolicy: 'no-referrer-when-downgrade',
            style: {
              border: 0,
              width: '100%',
              height: '100%',
              display: 'block',
            },
          })
        )}
      </View>

      <Text style={styles.hint}>
        {destination
          ? 'Rota no Google Maps, dentro do Peça Já — arraste e dê zoom aqui.'
          : 'Mapa Google dentro do Peça Já — arraste e dê zoom aqui.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  title: {
    flex: 1,
    fontSize: theme.fontSize.md,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.text,
  },
  badge: {
    backgroundColor: '#E8F0FE',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    color: '#1A73E8',
    fontSize: 11,
    fontWeight: '800',
  },
  mapBox: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#E8EEF5',
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
  },
  muted: {
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.sm,
    textAlign: 'center',
  },
  hint: {
    color: theme.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
