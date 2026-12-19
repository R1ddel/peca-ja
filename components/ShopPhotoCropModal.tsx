import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  clampPan,
  cropRectFromView,
  displayedSize,
  imageOffset,
  uriToDataUri,
  type CropView,
} from '@/utils/shopPhotoCrop';
import { theme } from '@/constants/theme';

export type ShopPhotoKind = 'image' | 'coverImage';

type Props = {
  visible: boolean;
  kind: ShopPhotoKind;
  uri: string | null;
  busy?: boolean;
  onCancel: () => void;
  onPickAnother: () => void;
  onConfirm: (result: { uri: string; base64: string; mimeType: string }) => void;
};

const ZOOM_STEP = 0.15;
const MOVE_STEP = 18;

export function ShopPhotoCropModal({
  visible,
  kind,
  uri,
  busy,
  onCancel,
  onPickAnother,
  onConfirm,
}: Props) {
  const [source, setSource] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panStart = useRef({ x: 0, y: 0 });
  const viewRef = useRef<CropView | null>(null);

  const aspect = kind === 'coverImage' ? 16 / 9 : 1;
  const title = kind === 'coverImage' ? 'Enquadrar foto de fundo' : 'Enquadrar foto de perfil';

  useEffect(() => {
    if (!visible || !uri) {
      setSource(null);
      setImageSize({ width: 0, height: 0 });
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    (async () => {
      try {
        let next = uri;
        try {
          next = await uriToDataUri(uri);
        } catch {
          // Pré-visualização ainda funciona com a URI original; o recorte tenta de novo ao confirmar.
          next = uri;
        }
        if (cancelled) return;
        setSource(next);
        Image.getSize(
          next,
          (width, height) => {
            if (!cancelled) setImageSize({ width, height });
          },
          () => {
            if (!cancelled) setError('Não foi possível medir a foto.');
          }
        );
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Não foi possível abrir a foto.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, uri]);

  const view = useMemo<CropView | null>(() => {
    if (!imageSize.width || !frame.width) return null;
    const next: CropView = {
      imageWidth: imageSize.width,
      imageHeight: imageSize.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom,
      panX: pan.x,
      panY: pan.y,
    };
    const clamped = clampPan(next);
    return { ...next, panX: clamped.panX, panY: clamped.panY };
  }, [imageSize, frame, zoom, pan]);

  viewRef.current = view;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const current = viewRef.current;
          panStart.current = { x: current?.panX ?? 0, y: current?.panY ?? 0 };
        },
        onPanResponderMove: (_, gesture) => {
          const current = viewRef.current;
          if (!current) return;
          const next = clampPan({
            ...current,
            panX: panStart.current.x + gesture.dx,
            panY: panStart.current.y + gesture.dy,
          });
          setPan({ x: next.panX, y: next.panY });
        },
      }),
    []
  );

  function nudge(dx: number, dy: number) {
    if (!view) return;
    const next = clampPan({ ...view, panX: view.panX + dx, panY: view.panY + dy });
    setPan({ x: next.panX, y: next.panY });
  }

  function changeZoom(delta: number) {
    if (!view) return;
    const nextZoom = Math.min(3, Math.max(1, Number((zoom + delta).toFixed(2))));
    const next = clampPan({ ...view, zoom: nextZoom });
    setZoom(nextZoom);
    setPan({ x: next.panX, y: next.panY });
  }

  async function confirm() {
    if (!source || !view || busy) return;
    setLoading(true);
    setError(null);
    try {
      const rect = cropRectFromView(view);
      let cropSource = source;
      if (!cropSource.startsWith('data:')) {
        try {
          cropSource = await uriToDataUri(cropSource);
        } catch {
          cropSource = source;
        }
      }
      const context = ImageManipulator.manipulate(cropSource);
      context.crop(rect);
      const rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.86,
        base64: true,
      });
      if (!saved.base64) throw new Error('Não foi possível gerar a foto enquadrada.');
      onConfirm({
        uri: saved.uri,
        base64: saved.base64,
        mimeType: 'image/jpeg',
      });
    } catch (e: any) {
      setError(e?.message || 'Não foi possível enquadrar a foto.');
    } finally {
      setLoading(false);
    }
  }

  const shown = view ? displayedSize(view) : null;
  const offset = view ? imageOffset(view) : null;

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.hint}>Arraste a foto para posicionar. Use + e − para aproximar.</Text>

          <View
            style={[styles.frame, { aspectRatio: aspect }]}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              setFrame({ width, height });
            }}
            {...responder.panHandlers}
          >
            {source && shown && offset ? (
              <Image
                source={{ uri: source }}
                style={{
                  position: 'absolute',
                  width: shown.width,
                  height: shown.height,
                  left: offset.left,
                  top: offset.top,
                }}
              />
            ) : (
              <ActivityIndicator color="#fff" />
            )}
            <View pointerEvents="none" style={styles.frameBorder} />
          </View>

          <View style={styles.tools}>
            <ToolButton icon="remove" label="Afastar" onPress={() => changeZoom(-ZOOM_STEP)} />
            <ToolButton icon="add" label="Aproximar" onPress={() => changeZoom(ZOOM_STEP)} />
            <ToolButton icon="arrow-back" label="Mover para a esquerda" onPress={() => nudge(-MOVE_STEP, 0)} />
            <ToolButton icon="arrow-forward" label="Mover para a direita" onPress={() => nudge(MOVE_STEP, 0)} />
            <ToolButton icon="arrow-up" label="Mover para cima" onPress={() => nudge(0, -MOVE_STEP)} />
            <ToolButton icon="arrow-down" label="Mover para baixo" onPress={() => nudge(0, MOVE_STEP)} />
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <TouchableOpacity style={styles.secondary} onPress={onPickAnother} disabled={!!busy || loading}>
            <Text style={styles.secondaryText}>Escolher outra foto</Text>
          </TouchableOpacity>

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancel} onPress={onCancel} disabled={!!busy || loading}>
              <Text style={styles.cancelText}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.confirm, (!view || busy || loading) && styles.confirmOff]}
              onPress={() => void confirm()}
              disabled={!view || !!busy || loading}
            >
              {busy || loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.confirmText}>Confirmar enquadramento</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function ToolButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={styles.tool}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={18} color={theme.colors.text} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#fff',
    borderRadius: 22,
    padding: 16,
  },
  title: {
    fontSize: 18,
    fontWeight: theme.fontWeight.extrabold,
    color: theme.colors.text,
  },
  hint: {
    marginTop: 4,
    marginBottom: 12,
    fontSize: 13,
    color: theme.colors.textSecondary,
    lineHeight: 18,
  },
  frame: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frameBorder: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.85)',
    borderRadius: 16,
  },
  tools: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  tool: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.background,
  },
  error: {
    marginTop: 10,
    color: theme.colors.error,
    fontSize: 13,
  },
  secondary: {
    marginTop: 12,
    alignItems: 'center',
    paddingVertical: 8,
  },
  secondaryText: {
    color: theme.colors.primary,
    fontWeight: theme.fontWeight.semibold,
    fontSize: 14,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  cancel: {
    flex: 1,
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: theme.colors.text,
    fontWeight: theme.fontWeight.semibold,
  },
  confirm: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  confirmOff: { opacity: 0.55 },
  confirmText: {
    color: '#fff',
    fontWeight: theme.fontWeight.bold,
    fontSize: 13,
    textAlign: 'center',
  },
});
