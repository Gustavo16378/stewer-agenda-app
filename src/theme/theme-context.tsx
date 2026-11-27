/**
 * Tema dark/light: segue o sistema por padrao, com toggle manual que persiste.
 *
 * Quem realmente aplica o tema e o NativeWind — ele acrescenta/remove a classe `.dark`,
 * e o `.dark:root` do global.css troca todas as variaveis de cor de uma vez. Aqui so
 * decidimos QUAL modo vale e guardamos a escolha do usuario.
 *
 * Tres estados de preferencia:
 *   'sistema' -> acompanha o aparelho (padrao)
 *   'dark' / 'light' -> escolha manual, vence o sistema
 *
 * O produto e dark-first (17 dos 19 frames do design sao escuros), mas "seguir o sistema"
 * e o comportamento pedido: um aparelho em modo claro abre o app claro.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme as useNativewindColorScheme } from 'nativewind';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Platform } from 'react-native';

const CHAVE_PREFERENCIA = 'stewer.tema';

export type PreferenciaTema = 'sistema' | 'dark' | 'light';
export type TemaEfetivo = 'dark' | 'light';

interface TemaContextValue {
  /** O que o usuario escolheu. */
  preferencia: PreferenciaTema;
  /** O tema que esta valendo agora, ja resolvido. */
  tema: TemaEfetivo;
  definirPreferencia: (p: PreferenciaTema) => void;
  /** Alterna entre claro e escuro, saindo de 'sistema' se for o caso. */
  alternarTema: () => void;
}

const TemaContext = createContext<TemaContextValue | null>(null);

function ehPreferencia(v: unknown): v is PreferenciaTema {
  return v === 'sistema' || v === 'dark' || v === 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { colorScheme, setColorScheme } = useNativewindColorScheme();
  const [preferencia, setPreferencia] = useState<PreferenciaTema>('sistema');

  // Restaura a escolha salva. Ate carregar, vale 'sistema' — que e o padrao mesmo.
  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const salvo = await AsyncStorage.getItem(CHAVE_PREFERENCIA);
        if (!cancelado && ehPreferencia(salvo)) {
          setPreferencia(salvo);
        }
      } catch {
        // sem storage, segue no padrao
      }
    })();
    return () => {
      cancelado = true;
    };
  }, []);

  // Repassa a preferencia para o NativeWind, que e quem liga a classe `.dark`.
  useEffect(() => {
    setColorScheme(preferencia === 'sistema' ? 'system' : preferencia);
  }, [preferencia, setColorScheme]);

  const definirPreferencia = useCallback((p: PreferenciaTema) => {
    setPreferencia(p);
    void AsyncStorage.setItem(CHAVE_PREFERENCIA, p).catch(() => undefined);
  }, []);

  // `colorScheme` do NativeWind ja e o valor resolvido (inclusive quando e 'system').
  const tema: TemaEfetivo = colorScheme === 'light' ? 'light' : 'dark';

  // No navegador, seguindo o sistema, o NativeWind resolve o esquema mas nao poe a classe
  // `.dark` no <html>: as cores ficavam claras com o resto do app achando que era escuro
  // (titulo some sobre a foto). Garante a classe a partir do tema efetivo.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const raiz = document.documentElement;
    raiz.classList.toggle('dark', tema === 'dark');
    // A barra do Chrome e o fundo por tras do app acompanham o tema escolhido.
    const fundo = CORES[tema].canvas;
    raiz.style.backgroundColor = fundo;
    document.body.style.backgroundColor = fundo;
    raiz.style.colorScheme = tema;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = fundo;
  }, [tema]);

  const alternarTema = useCallback(() => {
    definirPreferencia(tema === 'dark' ? 'light' : 'dark');
  }, [definirPreferencia, tema]);

  const value = useMemo<TemaContextValue>(
    () => ({ preferencia, tema, definirPreferencia, alternarTema }),
    [preferencia, tema, definirPreferencia, alternarTema]
  );

  return <TemaContext.Provider value={value}>{children}</TemaContext.Provider>;
}

export function useTema(): TemaContextValue {
  const ctx = useContext(TemaContext);
  if (!ctx) throw new Error('useTema precisa estar dentro de <ThemeProvider>.');
  return ctx;
}

/**
 * Cores literais para o que NAO passa por className: StatusBar, cor de fundo do
 * navegador, `placeholderTextColor` do TextInput, etc. Sao os mesmos valores do
 * global.css — a unica duplicacao aceitavel, porque essas APIs so aceitam string.
 */
export const CORES = {
  dark: {
    canvas: '#0C0C0C',
    surface: '#171310',
    ink: '#F0EBE4',
    gold: '#C9A96A',
    goldBorder: '#C9A96A',
    divider: 'rgba(241,235,224,0.1)',
    fieldBorder: 'rgba(241,235,224,0.16)',
    placeholder: 'rgba(240,235,228,0.4)',
    textMuted: '#8A8178',
  },
  light: {
    canvas: '#F2EDE5',
    surface: '#E9E2D6',
    ink: '#14110E',
    gold: '#7A5C28',
    goldBorder: '#C9A96A',
    divider: 'rgba(10,10,10,0.12)',
    fieldBorder: 'rgba(10,10,10,0.18)',
    placeholder: 'rgba(10,10,10,0.38)',
    textMuted: '#665D52',
  },
} as const satisfies Record<TemaEfetivo, Record<string, string>>;

/** Atalho para pegar a paleta literal do tema que esta valendo. */
export function useCores() {
  const { tema } = useTema();
  return CORES[tema];
}
