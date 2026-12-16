import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  TextInputProps,
  ActivityIndicator,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { navigateAfterAuth, sanitizeAuthReturnTo } from '@/utils/authReturnTo';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SaveLoginToggle } from '@/components/SaveLoginToggle';
import { useAuth } from '@/context/AuthContext';
import { theme } from '@/constants/theme';
import { platformHealth } from '@/services/platformClient';
import { suggestStrongPassword } from '@/utils/suggestPassword';
import { isValidEmail, normalizeEmail } from '@/utils/authEmail';
import { clearSavedLogin, getSavedLogin, saveLogin } from '@/utils/savedLogin';
import { useIsMobileLayout } from '@/utils/mobileLayout';

const LOGIN_BG = require('../assets/images/login-chapada-bg.jpg');

/** Verde institucional Peça Já (referência + theme). */
const GREEN = theme.colors.primary;
const GREEN_DARK = theme.colors.primaryDark;
const CREAM = '#F5F3EE';
const FIELD_BG = '#EDEBE6';
const INK = '#1A1F1C';
const MUTED = '#6B736E';

function resolveAssetUri(src: unknown): string {
  if (src && typeof src === 'object' && 'uri' in src) {
    return String((src as { uri?: string }).uri || '');
  }
  return '';
}

/**
 * Marca limpa: só Text + Views (sem PNG/SVG Text).
 * Nada de imagem recortada — zero halo branco.
 */
function BrandWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <View
      style={[styles.brandBlock, compact && styles.brandBlockDesktop]}
      accessibilityLabel="Peça Já"
    >
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <View style={[styles.speedCol, compact && { gap: 5 }]}>
            <View
              style={[styles.speedLine, compact && styles.speedLineDesktop, { width: compact ? 22 : 26 }]}
            />
            <View
              style={[styles.speedLine, compact && styles.speedLineDesktop, { width: compact ? 28 : 30 }]}
            />
            <View
              style={[styles.speedLine, compact && styles.speedLineDesktop, { width: compact ? 20 : 22 }]}
            />
            <View
              style={[styles.speedLine, compact && styles.speedLineDesktop, { width: compact ? 14 : 14 }]}
            />
          </View>
          <View style={[styles.pWrap, compact && styles.pWrapDesktop]}>
            <Text style={[styles.pLetter, compact && styles.pLetterDesktop]}>P</Text>
            <Ionicons
              name="leaf"
              size={compact ? 13 : 14}
              color={GREEN_DARK}
              style={[styles.pLeaf, compact && styles.pLeafDesktop]}
            />
          </View>
        </View>
        <Text style={[styles.brandWord, compact && styles.brandWordDesktop]}>eça Já!</Text>
      </View>
      <View style={[styles.brandLine, compact && styles.brandLineDesktop]} />
      <Text style={[styles.brandTagline, compact && styles.brandTaglineDesktop]}>
        delivery que chega até você
      </Text>
    </View>
  );
}

/**
 * Arte da Chapada (retrato 720×1280).
 * Full-bleed cover nos dois: `auto 100%` no PC virava um filete atrás do card
 * (laterais verdes mortas). Crop no miolo (vale/cachoeira), não no céu.
 */
function LoginArt({ mode }: { mode: 'mobileHero' | 'desktop' }) {
  const uri = useMemo(() => resolveAssetUri(LOGIN_BG), []);
  /** Mobile um pouco mais baixo; PC mostra mais vale/cachoeira ao redor do card. */
  const position = mode === 'mobileHero' ? '50% 42%' : '50% 38%';

  if (Platform.OS === 'web' && uri) {
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          {
            backgroundColor: GREEN_DARK,
            backgroundImage: `url("${uri}")`,
            backgroundSize: 'cover',
            backgroundPosition: position,
            backgroundRepeat: 'no-repeat',
          } as ViewStyle,
        ]}
      />
    );
  }

  return (
    <Image
      source={LOGIN_BG}
      style={[
        StyleSheet.absoluteFillObject,
        Platform.OS === 'web' ? ({ objectPosition: position } as ViewStyle) : null,
      ]}
      resizeMode="cover"
    />
  );
}

export type AuthMode = 'login' | 'recover' | 'register';

type Props = {
  initialMode?: AuthMode;
};

function SoftField({
  label,
  icon,
  isPassword,
  compact = false,
  ...props
}: TextInputProps & {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  isPassword?: boolean;
  /** Só PC — mobile não passa isso. */
  compact?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <View style={[fieldStyles.wrap, compact && fieldStyles.wrapDesktop]}>
      <Text style={[fieldStyles.label, compact && fieldStyles.labelDesktop]}>{label}</Text>
      <View style={[fieldStyles.box, compact && fieldStyles.boxDesktop]}>
        <Ionicons
          name={icon}
          size={compact ? 17 : 18}
          color={MUTED}
          style={fieldStyles.icon}
        />
        <TextInput
          style={[fieldStyles.input, compact && fieldStyles.inputDesktop]}
          placeholderTextColor="#9AA39C"
          secureTextEntry={isPassword && !show}
          {...props}
        />
        {isPassword ? (
          <TouchableOpacity onPress={() => setShow((s) => !s)} hitSlop={8} style={fieldStyles.eye}>
            <Ionicons
              name={show ? 'eye-off-outline' : 'eye-outline'}
              size={compact ? 19 : 20}
              color={MUTED}
            />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

function PrimaryBtn({
  title,
  onPress,
  loading,
  variant = 'solid',
  compact = false,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  variant?: 'solid' | 'soft';
  compact?: boolean;
}) {
  const disabled = !!loading;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.88}
      style={[
        btnStyles.base,
        compact && btnStyles.baseDesktop,
        variant === 'solid' ? btnStyles.solid : btnStyles.soft,
        disabled && { opacity: 0.65 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'solid' ? '#fff' : INK} />
      ) : (
        <Text
          style={[
            btnStyles.text,
            compact && btnStyles.textDesktop,
            variant === 'soft' && btnStyles.textSoft,
          ]}
        >
          {title}
        </Text>
      )}
    </TouchableOpacity>
  );
}

export function CustomerAuthForm({ initialMode = 'login' }: Props) {
  /** Mesmo corte do app: phone ≤430 = sheet; acima = card flutuante. */
  const isMobile = useIsMobileLayout();
  const isDesktop = !isMobile;
  const { returnTo, email: emailParam } = useLocalSearchParams<{
    returnTo?: string;
    email?: string;
  }>();
  const { login, register, requestPasswordReset, resetPassword } = useAuth();
  const returnPath = sanitizeAuthReturnTo(returnTo);
  const needsCloud = returnPath === '/checkout';
  const returnHint = useMemo(() => {
    if (!returnPath) return null;
    if (returnPath === '/checkout') {
      return 'Depois de entrar você volta ao checkout.';
    }
    return 'Depois de entrar você volta para onde estava.';
  }, [returnPath]);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [recoverStep, setRecoverStep] = useState<'email' | 'code'>('email');
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    void (async () => {
      const fromQuery =
        typeof emailParam === 'string' && emailParam.includes('@')
          ? normalizeEmail(emailParam)
          : '';
      if (initialMode === 'register') {
        await clearSavedLogin('customer');
        setEmail(fromQuery);
        setPassword('');
        setSaveCredentials(false);
      } else if (initialMode === 'login') {
        if (fromQuery) {
          setEmail(fromQuery);
          setSaveCredentials(true);
        } else {
          const saved = await getSavedLogin('customer');
          if (saved?.email) {
            setEmail(saved.email);
            setSaveCredentials(true);
          }
        }
        setPassword('');
      }
      const h = await platformHealth();
      setApiOnline(h.online);
    })();
  }, [initialMode, emailParam]);

  const switchMode = useCallback((next: AuthMode) => {
    setMode(next);
    setError('');
    setInfo('');
    setRecoverStep('email');
    setResetCode('');
    setPassword('');
    setConfirmPassword('');
    setPasswordOpen(false);
    if (next === 'register') {
      setEmail('');
      setName('');
      setPhone('');
      setAddress('');
      setSaveCredentials(false);
      void clearSavedLogin('customer');
    }
  }, []);

  async function persistEmail(em: string) {
    if (mode !== 'login') {
      await clearSavedLogin('customer');
      return;
    }
    if (saveCredentials) await saveLogin('customer', em);
    else await clearSavedLogin('customer');
  }

  async function onLogin() {
    const em = normalizeEmail(email);
    if (!isValidEmail(em) || !password) {
      setError('Preencha e-mail e senha.');
      return;
    }
    setLoading(true);
    setError('');
    setInfo('');
    const requireCloud = needsCloud || apiOnline === true;
    const result = await login(em, password, { requireCloud });
    setLoading(false);
    if (!result.success) {
      setError(result.error ?? 'Não foi possível entrar.');
      return;
    }
    if (requireCloud && result.cloud === false) {
      setError(
        'Login ficou só neste aparelho. Pix precisa da nuvem — tente de novo ou recupere a senha.'
      );
      return;
    }
    await persistEmail(em);
    navigateAfterAuth(returnTo);
  }

  async function onRegister() {
    const em = normalizeEmail(email);
    if (!name.trim() || !isValidEmail(em) || !phone.trim() || !address.trim() || !password) {
      setError('Preencha nome, e-mail, telefone, endereço e senha.');
      return;
    }
    if (password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('As senhas não coincidem.');
      return;
    }
    setLoading(true);
    setError('');
    setInfo('');
    const requireCloud = needsCloud || apiOnline === true;
    const result = await register(
      {
        name: name.trim(),
        email: em,
        phone: phone.trim(),
        password,
        address: address.trim(),
      },
      { requireCloud }
    );
    setLoading(false);
    if (!result.success) {
      setError(result.error ?? 'Não foi possível criar a conta.');
      return;
    }
    if (requireCloud && result.cloud === false) {
      setError('Conta criada só neste aparelho. Pix precisa da nuvem — tente cadastrar de novo.');
      return;
    }
    await persistEmail(em);
    navigateAfterAuth(returnTo);
  }

  async function onRequestCode() {
    const em = normalizeEmail(email);
    if (!isValidEmail(em)) {
      setError('Informe o e-mail da conta.');
      return;
    }
    setLoading(true);
    setError('');
    setInfo('');
    await requestPasswordReset(em);
    setLoading(false);
    setInfo('Se a conta existir, enviaremos as instruções por e-mail.');
    setRecoverStep('code');
  }

  async function onConfirmReset() {
    const em = normalizeEmail(email);
    if (!isValidEmail(em) || !resetCode.trim() || !password || !confirmPassword) {
      setError('Preencha e-mail, código e a nova senha duas vezes.');
      return;
    }
    if (password.length < 6) {
      setError('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('As senhas não coincidem.');
      return;
    }
    setLoading(true);
    setError('');
    const result = await resetPassword(em, password, resetCode.trim());
    setLoading(false);
    if (!result.success) {
      setError(result.error ?? 'Não foi possível redefinir a senha.');
      return;
    }
    await persistEmail(em);
    const entered = await login(em, password);
    if (entered.success) {
      router.replace('/(tabs)');
      return;
    }
    setInfo('Senha atualizada. Entre com a nova senha.');
    switchMode('login');
    setPassword(password);
  }

  /** Compactação só no PC — mobile não recebe. */
  const pc = isDesktop;

  const formBody = (
    <>
                {mode === 'login' ? (
                  <Text style={[styles.loginTitle, pc && styles.loginTitleDesktop]}>Login</Text>
                ) : (
                  <Text style={[styles.headline, pc && styles.headlineDesktop]}>
                    <Text style={[styles.headlineBold, pc && styles.headlineBoldDesktop]}>
                      {mode === 'register' ? 'Crie sua conta' : 'Recupere o acesso'}
                    </Text>
                    {'\n'}
                    <Text style={[styles.headlineSub, pc && styles.headlineSubDesktop]}>
                      {mode === 'register' ? 'e comece a pedir' : 'em poucos passos'}
                    </Text>
                  </Text>
                )}

                {apiOnline === false ? (
                  <View style={styles.bannerWarn}>
                    <View style={[styles.dot, { backgroundColor: theme.colors.error }]} />
                    <Text style={styles.bannerText}>Offline — verifique a conexão</Text>
                  </View>
                ) : null}

                {error ? (
                  <View style={styles.bannerErr}>
                    <Ionicons name="alert-circle" size={18} color={theme.colors.error} />
                    <Text style={styles.bannerErrText}>{error}</Text>
                  </View>
                ) : null}
                {info ? (
                  <View style={styles.bannerOk}>
                    <Ionicons name="checkmark-circle" size={18} color={GREEN_DARK} />
                    <Text style={styles.bannerOkText}>{info}</Text>
                  </View>
                ) : null}
                {returnHint && (mode === 'login' || mode === 'register') ? (
                  <View style={styles.bannerOk}>
                    <Ionicons name="arrow-undo-outline" size={16} color={GREEN_DARK} />
                    <Text style={styles.bannerOkText}>{returnHint}</Text>
                  </View>
                ) : null}

                {mode === 'login' ? (
                  <>
                    <SoftField
                      compact={pc}
                      label="E-mail ou usuário"
                      placeholder="Digite seu e-mail ou usuário"
                      icon="mail-outline"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="username"
                    />
                    <SoftField
                      compact={pc}
                      label="Senha"
                      placeholder="Digite sua senha"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={setPassword}
                      isPassword
                      autoComplete="current-password"
                      textContentType="password"
                    />
                    <TouchableOpacity
                      onPress={() => switchMode('recover')}
                      style={[styles.forgotWrap, pc && styles.forgotWrapDesktop]}
                      accessibilityRole="link"
                    >
                      <Text style={[styles.forgot, pc && styles.forgotDesktop]}>
                        Esqueceu sua senha?
                      </Text>
                    </TouchableOpacity>
                    <SaveLoginToggle
                      compact={pc}
                      checked={saveCredentials}
                      onChange={setSaveCredentials}
                    />
                    <PrimaryBtn compact={pc} title="Entrar" onPress={() => void onLogin()} loading={loading} />
                    <View style={{ height: pc ? 8 : 10 }} />
                    <PrimaryBtn
                      compact={pc}
                      title="Criar conta"
                      variant="soft"
                      onPress={() => switchMode('register')}
                    />
                  </>
                ) : null}

                {mode === 'recover' ? (
                  <>
                    <Text style={styles.helpText}>
                      Se a conta existir, enviaremos as instruções por e-mail. Use o código recebido
                      para criar uma senha nova.
                    </Text>
                    <SoftField
                      compact={pc}
                      label="E-mail da conta"
                      placeholder="seu@email.com"
                      icon="mail-outline"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={recoverStep === 'email'}
                    />
                    {recoverStep === 'code' ? (
                      <>
                        <SoftField
                          compact={pc}
                          label="Código"
                          placeholder="8 caracteres"
                          icon="shield-checkmark-outline"
                          value={resetCode}
                          onChangeText={(t) => setResetCode(t.toUpperCase())}
                          autoCapitalize="characters"
                        />
                        <SoftField
                          compact={pc}
                          label="Nova senha"
                          placeholder="Mínimo 6 caracteres"
                          icon="lock-closed-outline"
                          value={password}
                          onChangeText={setPassword}
                          isPassword
                          autoComplete="off"
                          textContentType="none"
                          importantForAutofill="no"
                          onFocus={() => setPasswordOpen(true)}
                          editable={passwordOpen}
                        />
                        <TouchableOpacity
                          onPress={() => {
                            const next = suggestStrongPassword();
                            setPasswordOpen(true);
                            setPassword(next);
                            setConfirmPassword(next);
                          }}
                          style={styles.linkCenter}
                        >
                          <Text style={styles.forgot}>Sugerir uma senha forte (opcional)</Text>
                        </TouchableOpacity>
                        <SoftField
                          compact={pc}
                          label="Confirmar nova senha"
                          placeholder="Repita a senha"
                          icon="lock-closed-outline"
                          value={confirmPassword}
                          onChangeText={setConfirmPassword}
                          isPassword
                          autoComplete="off"
                          textContentType="none"
                          importantForAutofill="no"
                          onFocus={() => setPasswordOpen(true)}
                          editable={passwordOpen}
                        />
                        <PrimaryBtn
                          compact={pc}
                          title="Salvar senha e entrar"
                          onPress={() => void onConfirmReset()}
                          loading={loading}
                        />
                        <TouchableOpacity
                          onPress={() => {
                            setRecoverStep('email');
                            setInfo('');
                            setError('');
                          }}
                          style={styles.linkCenter}
                        >
                          <Text style={styles.forgot}>Voltar e pedir outro código</Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <>
                        <PrimaryBtn
                          compact={pc}
                          title="Gerar código de recuperação"
                          onPress={() => void onRequestCode()}
                          loading={loading}
                        />
                        <TouchableOpacity
                          onPress={() => {
                            const keep = email;
                            setError('');
                            switchMode('register');
                            setEmail(keep);
                            setInfo('Crie a conta com este e-mail.');
                          }}
                          style={styles.linkCenter}
                        >
                          <Text style={styles.forgot}>Não achei a conta — criar com este e-mail</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => switchMode('login')}
                          style={styles.linkCenter}
                        >
                          <Text style={styles.forgot}>Voltar ao login</Text>
                        </TouchableOpacity>
                      </>
                    )}
                  </>
                ) : null}

                {mode === 'register' ? (
                  <>
                    <SoftField
                      compact={pc}
                      label="Nome"
                      placeholder="Como quer ser chamado"
                      icon="person-outline"
                      value={name}
                      onChangeText={setName}
                    />
                    <SoftField
                      compact={pc}
                      label="E-mail"
                      placeholder="seu@email.com"
                      icon="mail-outline"
                      value={email}
                      onChangeText={setEmail}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="off"
                      textContentType="none"
                    />
                    <SoftField
                      compact={pc}
                      label="Telefone"
                      placeholder="(75) 99999-9999"
                      icon="call-outline"
                      value={phone}
                      onChangeText={setPhone}
                      keyboardType="phone-pad"
                    />
                    <SoftField
                      compact={pc}
                      label="Endereço de entrega"
                      placeholder="Rua, número, bairro"
                      icon="location-outline"
                      value={address}
                      onChangeText={setAddress}
                    />
                    <SoftField
                      compact={pc}
                      label="Senha"
                      placeholder="Mínimo 6 caracteres"
                      icon="lock-closed-outline"
                      value={password}
                      onChangeText={setPassword}
                      isPassword
                      autoComplete="off"
                      textContentType="none"
                      importantForAutofill="no"
                      onFocus={() => setPasswordOpen(true)}
                      editable={passwordOpen}
                    />
                    <TouchableOpacity
                      onPress={() => {
                        const next = suggestStrongPassword();
                        setPasswordOpen(true);
                        setPassword(next);
                        setConfirmPassword(next);
                      }}
                      style={styles.linkCenter}
                    >
                      <Text style={styles.forgot}>Sugerir uma senha forte (opcional)</Text>
                    </TouchableOpacity>
                    <SoftField
                      compact={pc}
                      label="Confirmar senha"
                      placeholder="Repita a senha"
                      icon="lock-closed-outline"
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      isPassword
                      autoComplete="off"
                      textContentType="none"
                      importantForAutofill="no"
                      onFocus={() => setPasswordOpen(true)}
                      editable={passwordOpen}
                    />
                    <PrimaryBtn
                      compact={pc}
                      title="Criar e entrar"
                      onPress={() => void onRegister()}
                      loading={loading}
                    />
                    <View style={{ height: 10 }} />
                    <PrimaryBtn
                      compact={pc}
                      title="Já tenho conta"
                      variant="soft"
                      onPress={() => switchMode('login')}
                    />
                  </>
                ) : null}
    </>
  );

  const chapadaMark = (
    <View style={[styles.footer, pc && styles.footerDesktop]}>
      <View style={styles.footerMark}>
        <Ionicons name="leaf" size={14} color="rgba(255,255,255,0.95)" />
      </View>
      <Text style={styles.footerText}>CHAPADA DIAMANTINA • BA</Text>
    </View>
  );

  /** Fora do card — botões soltos, sem “div” de Outros acessos. */
  const accessOutside =
    mode === 'login' ? (
      <View style={[styles.accessOutside, pc && styles.accessOutsideDesktop]}>
        <TouchableOpacity
          style={[styles.accessChip, pc && styles.accessChipDesktop]}
          onPress={() => router.push('/partner/merchant-apply' as any)}
          activeOpacity={0.85}
        >
          <View style={[styles.accessChipIcon, pc && styles.accessChipIconDesktop]}>
            <Ionicons name="storefront-outline" size={pc ? 17 : 18} color={GREEN_DARK} />
          </View>
          <Text style={[styles.accessChipText, pc && styles.accessChipTextDesktop]}>
            Cadastrar seu comércio
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.accessChip, pc && styles.accessChipDesktop]}
          onPress={() => router.push('/driver/login' as any)}
          activeOpacity={0.85}
        >
          <View style={[styles.accessChipIcon, pc && styles.accessChipIconDesktop]}>
            <Ionicons name="bicycle-outline" size={pc ? 17 : 18} color={GREEN_DARK} />
          </View>
          <Text style={[styles.accessChipText, pc && styles.accessChipTextDesktop]}>
            Entrar como entregador
          </Text>
        </TouchableOpacity>
      </View>
    ) : null;

  if (isMobile) {
    // Card flutuante central (sobra da arte nas laterais). Fundo cover intacto.
    return (
      <View style={styles.root}>
        <LoginArt mode="mobileHero" />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.mobileColumn}
        >
          <ScrollView
            contentContainerStyle={styles.mobileFloatScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <BrandWordmark />
            <View style={[styles.card, styles.cardMobile]}>{formBody}</View>
            {accessOutside}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <LoginArt mode="desktop" />
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView
            contentContainerStyle={[styles.scroll, styles.scrollDesktop]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.desktopStack}>
              <BrandWordmark compact />
              <View style={[styles.card, styles.cardDesktop]}>{formBody}</View>
              {accessOutside}
              {chapadaMark}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const fieldStyles = StyleSheet.create({
  wrap: { marginBottom: 14 },
  wrapDesktop: { marginBottom: 10 },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: MUTED,
    marginBottom: 8,
  },
  labelDesktop: { fontSize: 12, marginBottom: 5 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FIELD_BG,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 52,
  },
  boxDesktop: {
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  icon: { marginRight: 10 },
  input: {
    flex: 1,
    fontSize: 15,
    color: INK,
    paddingVertical: Platform.OS === 'web' ? 14 : 12,
  },
  inputDesktop: {
    fontSize: 14,
    paddingVertical: 10,
  },
  eye: { padding: 4 },
});

const btnStyles = StyleSheet.create({
  base: {
    borderRadius: 14,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  baseDesktop: {
    borderRadius: 12,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  solid: { backgroundColor: GREEN },
  soft: { backgroundColor: FIELD_BG },
  text: { color: '#fff', fontSize: 16, fontWeight: '800' },
  textDesktop: { fontSize: 15 },
  textSoft: { color: INK },
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: GREEN_DARK },
  safe: { flex: 1 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  scrollDesktop: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 16,
    paddingBottom: 16,
    paddingHorizontal: 24,
  },
  desktopStack: {
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
  },
  mobileColumn: {
    flex: 1,
  },
  mobileFloatScroll: {
    flexGrow: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingTop: 72,
    paddingBottom: 24,
  },
  card: {
    backgroundColor: CREAM,
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 20,
    width: '100%',
    maxWidth: 420,
    ...Platform.select({
      web: {
        boxShadow: '0 18px 48px rgba(0,40,24,0.28)',
      },
      default: {
        shadowColor: '#002818',
        shadowOpacity: 0.22,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 12 },
        elevation: 10,
      },
    }),
  },
  cardMobile: {
    borderRadius: 28,
    alignSelf: 'center',
    maxWidth: 340,
  },
  cardDesktop: {
    borderRadius: 24,
    alignSelf: 'stretch',
    maxWidth: 400,
    width: '100%',
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 16,
  },
  accessOutside: {
    width: '100%',
    maxWidth: 340,
    alignSelf: 'center',
    marginTop: 14,
    gap: 10,
    paddingHorizontal: 4,
  },
  accessOutsideDesktop: {
    maxWidth: 400,
    width: '100%',
    marginTop: 10,
    gap: 8,
    paddingHorizontal: 0,
  },
  accessChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(245,243,238,0.9)',
    ...Platform.select({
      web: { boxShadow: '0 4px 12px rgba(0,40,24,0.16)' },
      default: {
        shadowColor: '#002818',
        shadowOpacity: 0.12,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      },
    }),
  },
  accessChipDesktop: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 8,
  },
  accessChipIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accessChipIconDesktop: {
    width: 26,
    height: 26,
    borderRadius: 7,
  },
  accessChipText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: INK,
  },
  accessChipTextDesktop: {
    fontSize: 12,
  },
  /** Sobe só a marca; margem extra embaixo mantém a div do login no lugar. */
  brandBlock: {
    alignItems: 'center',
    alignSelf: 'center',
    marginTop: -20,
    marginBottom: 40,
  },
  brandBlockDesktop: {
    marginTop: 0,
    marginBottom: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  brandMark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  speedCol: {
    justifyContent: 'center',
    gap: 6,
    paddingRight: 2,
  },
  speedLine: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: '#fff',
    alignSelf: 'flex-end',
  },
  speedLineDesktop: {
    height: 3,
  },
  pWrap: {
    position: 'relative',
    width: 36,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pWrapDesktop: {
    width: 36,
    height: 50,
  },
  pLetter: {
    color: '#fff',
    fontSize: 46,
    fontWeight: '900',
    lineHeight: 52,
    letterSpacing: -1,
    textShadowColor: 'rgba(0, 40, 24, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  pLetterDesktop: {
    fontSize: 44,
    lineHeight: 50,
  },
  pLeaf: {
    position: 'absolute',
    right: 2,
    top: 14,
  },
  pLeafDesktop: {
    right: 2,
    top: 13,
  },
  brandWord: {
    color: '#fff',
    fontSize: 44,
    fontWeight: '800',
    letterSpacing: -0.8,
    lineHeight: 52,
    textShadowColor: 'rgba(0, 40, 24, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  brandWordDesktop: {
    fontSize: 42,
    lineHeight: 50,
  },
  brandLine: {
    width: 56,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.92)',
    marginTop: 10,
    marginBottom: 10,
    alignSelf: 'center',
  },
  brandLineDesktop: {
    width: 52,
    height: 3,
    marginTop: 10,
    marginBottom: 10,
  },
  brandTagline: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.92)',
    letterSpacing: 1.1,
    textTransform: 'lowercase',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 40, 24, 0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  brandTaglineDesktop: {
    fontSize: 13,
    letterSpacing: 1.1,
  },
  loginTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: INK,
    textAlign: 'center',
    marginBottom: 18,
  },
  loginTitleDesktop: {
    fontSize: 20,
    marginBottom: 12,
  },
  headline: {
    marginBottom: 18,
    textAlign: 'center',
  },
  headlineDesktop: {
    marginBottom: 12,
  },
  headlineBold: {
    fontSize: 20,
    fontWeight: '800',
    color: INK,
    lineHeight: 26,
    textAlign: 'center',
  },
  headlineBoldDesktop: {
    fontSize: 17,
    lineHeight: 22,
  },
  headlineSub: {
    fontSize: 17,
    fontWeight: '400',
    color: INK,
    lineHeight: 24,
    textAlign: 'center',
  },
  headlineSubDesktop: {
    fontSize: 14,
    lineHeight: 20,
  },
  helpText: {
    fontSize: 13,
    color: MUTED,
    lineHeight: 19,
    marginBottom: 14,
  },
  forgotWrap: {
    alignSelf: 'flex-end',
    marginTop: -4,
    marginBottom: 10,
  },
  forgotWrapDesktop: {
    marginTop: -2,
    marginBottom: 8,
  },
  forgot: {
    color: GREEN,
    fontWeight: '700',
    fontSize: 13,
  },
  forgotDesktop: {
    fontSize: 12,
  },
  linkCenter: {
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 4,
  },
  bannerWarn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: theme.colors.errorLight,
    marginBottom: 12,
  },
  bannerErr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.errorLight,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  bannerOk: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.primaryLight,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  bannerText: { flex: 1, fontSize: 12, color: theme.colors.textSecondary },
  bannerErrText: { color: theme.colors.error, fontSize: 13, flex: 1, lineHeight: 18 },
  bannerOkText: { color: GREEN_DARK, fontSize: 13, flex: 1, lineHeight: 18 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  footer: {
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 4,
    gap: 6,
  },
  footerDesktop: {
    marginTop: 10,
    marginBottom: 0,
    gap: 4,
  },
  footerMark: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerText: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
});
