/**
 * Agenda em grade, como uma planilha: as horas descem nas linhas (meia hora cada), os
 * dias vao nas colunas (um no Dia, sete na Semana).
 *
 *   - atendimento e um bloco do tamanho da duracao; tocar abre o atendimento;
 *   - arrastar remarca: segurar e arrastar no celular/tablet (para nao brigar com a
 *     rolagem), arrastar direto com o mouse. Encaixa de 15 em 15 minutos, pode trocar de
 *     dia na semana e pede confirmacao antes de mandar para a API;
 *   - bloqueio aparece hachurado; tocar nele oferece liberar;
 *   - fora do expediente da grade semanal fica sombreado;
 *   - tocar num horario vazio abre o bloqueio ja com aquela meia hora (ou marcar alguem).
 *
 * So o que ainda vai acontecer e esta marcado pode ser arrastado: atendimento passado,
 * concluido ou que faltou nao se remarca (a API recusa).
 */
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import type { Agendamento, Bloqueio, Disponibilidade } from '@/api/types';
import { cn } from '@/lib/cn';
import {
  formatHora,
  isHoje,
  nomeDiaSemana,
  parseCalendarDate,
  primeiroNome,
  type CalendarDate,
  type DiaSemana,
} from '@/lib/datetime';
import {
  bloqueiosDoDia,
  destinoDoArraste,
  expedienteDoDia,
  horaDosMinutos,
  janelaDaGrade,
  MINUTOS_POR_LINHA,
  minutosNoDia,
  podeRemarcar,
  type BloqueioNoDia,
} from '@/lib/grade-agenda';
import { useCores } from '@/theme/theme-context';

const ALTURA_LINHA = 30; // px por meia hora
const PX_POR_MINUTO = ALTURA_LINHA / MINUTOS_POR_LINHA;
const CALHA = 46; // coluna das horas
const LARGURA_MIN_COLUNA = 88; // semana no celular rola para o lado

/** Mouse arrasta na hora; dedo precisa segurar antes (senao a pagina nao rola). */
const ponteiroFino =
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(pointer: fine)').matches;

export interface Remarcacao {
  item: Agendamento;
  dia: CalendarDate;
  inicioMin: number;
}

export function GradeAgenda({
  dias,
  agendamentos,
  bloqueios,
  faixas,
  aoAbrir,
  aoRemarcar,
  aoTocarVago,
  aoTocarBloqueio,
}: {
  dias: CalendarDate[];
  agendamentos: Agendamento[];
  bloqueios: Bloqueio[];
  faixas: Disponibilidade[];
  aoAbrir: (item: Agendamento) => void;
  aoRemarcar: (r: Remarcacao) => void;
  aoTocarVago: (dia: CalendarDate, minuto: number) => void;
  aoTocarBloqueio: (b: BloqueioNoDia) => void;
}) {
  const cores = useCores();
  const [largura, setLargura] = useState(0);
  const janela = useMemo(
    () => janelaDaGrade(dias, faixas, agendamentos, bloqueios),
    [dias, faixas, agendamentos, bloqueios]
  );
  const linhas = useMemo(() => {
    const l: number[] = [];
    for (let m = janela.inicio; m < janela.fim; m += MINUTOS_POR_LINHA) l.push(m);
    return l;
  }, [janela]);
  const altura = linhas.length * ALTURA_LINHA;

  const colunaLivre = largura > 0 ? (largura - CALHA) / dias.length : 0;
  const larguraColuna = Math.max(colunaLivre, dias.length > 1 ? LARGURA_MIN_COLUNA : 0);
  const rola = dias.length > 1 && colunaLivre < LARGURA_MIN_COLUNA;
  const larguraTotal = CALHA + larguraColuna * dias.length;

  const porDia = useMemo(() => {
    const mapa = new Map<CalendarDate, Agendamento[]>();
    for (const dia of dias) mapa.set(dia, []);
    for (const a of agendamentos) {
      if (a.status === 'CANCELADO') continue;
      for (const dia of dias) {
        const ini = minutosNoDia(a.inicio, dia);
        if (ini !== null && ini >= 0 && ini < 24 * 60) mapa.get(dia)?.push(a);
      }
    }
    return mapa;
  }, [dias, agendamentos]);

  const topo = (min: number) => (min - janela.inicio) * PX_POR_MINUTO;

  const conteudo = (
    <View style={{ width: largura > 0 ? larguraTotal : '100%' }}>
      {/* cabecalho dos dias (so na semana) */}
      {dias.length > 1 ? (
        <View className="flex-row border-b border-borda" style={{ paddingLeft: CALHA }}>
          {dias.map((dia) => {
            const d = parseCalendarDate(dia);
            const hoje = isHoje(dia);
            return (
              <View key={dia} style={{ width: larguraColuna }} className="items-center py-2">
                <Text
                  className={cn(
                    'font-sans-medium text-ui-xs',
                    hoje ? 'text-latao' : 'text-texto-3'
                  )}
                >
                  {d ? nomeDiaSemana(d.getDay() as DiaSemana).slice(0, 3) : ''}
                </Text>
                <Text className={cn('font-display text-ds-20', hoje ? 'text-latao' : 'text-texto')}>
                  {d?.getDate()}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <View className="flex-row" style={{ height: altura }}>
        {/* horas */}
        <View style={{ width: CALHA }}>
          {linhas.map((m) => (
            <View key={m} style={{ height: ALTURA_LINHA }}>
              {m % 60 === 0 ? (
                <Text className="-mt-[7px] font-sans text-ui-xs text-texto-3">
                  {horaDosMinutos(m)}
                </Text>
              ) : null}
            </View>
          ))}
        </View>

        {dias.map((dia) => {
          const expediente = expedienteDoDia(faixas, dia);
          const blocos = bloqueiosDoDia(bloqueios, dia);
          return (
            <View
              key={dia}
              style={{ width: larguraColuna, height: altura }}
              className="border-l border-borda"
            >
              {/* celulas: sombreadas fora do expediente; tocar numa vazia bloqueia/marca */}
              {linhas.map((m) => {
                const trabalha = expediente.some((f) => m >= f.inicio && m < f.fim);
                return (
                  <Pressable
                    key={m}
                    onPress={() => aoTocarVago(dia, m)}
                    accessibilityRole="button"
                    accessibilityLabel={`${horaDosMinutos(m)}, horário vazio`}
                    style={{ height: ALTURA_LINHA }}
                    className={cn(
                      'border-t',
                      m % 60 === 0 ? 'border-borda' : 'border-borda/40',
                      !trabalha && 'bg-borda/25'
                    )}
                  />
                );
              })}

              {blocos.map((b) => {
                const ini = Math.max(b.inicio, janela.inicio);
                const fim = Math.min(b.fim, janela.fim);
                if (fim <= ini) return null;
                return (
                  <Pressable
                    key={b.bloqueio.id ?? `${b.inicio}`}
                    onPress={() => aoTocarBloqueio(b)}
                    accessibilityRole="button"
                    accessibilityLabel={`Bloqueado das ${horaDosMinutos(b.inicio)} às ${horaDosMinutos(b.fim)}${b.bloqueio.motivo ? `, ${b.bloqueio.motivo}` : ''}`}
                    className="absolute left-[2px] right-[2px] overflow-hidden border border-dashed border-cadeira/60 px-2 py-1"
                    style={[
                      { top: topo(ini), height: (fim - ini) * PX_POR_MINUTO },
                      Platform.OS === 'web'
                        ? ({
                            backgroundImage: `repeating-linear-gradient(135deg, ${cores.fieldBorder} 0 6px, transparent 6px 12px)`,
                          } as object)
                        : { backgroundColor: cores.divider },
                    ]}
                  >
                    <Text className="font-sans-medium text-ui-xs text-texto-2" numberOfLines={1}>
                      {b.bloqueio.motivo || 'Bloqueado'}
                    </Text>
                  </Pressable>
                );
              })}

              {(porDia.get(dia) ?? []).map((a) => {
                const ini = minutosNoDia(a.inicio, dia) ?? 0;
                const dur = Math.max(
                  15,
                  a.duracaoMinutos ?? (minutosNoDia(a.fim, dia) ?? ini + 30) - ini
                );
                return (
                  <BlocoAtendimento
                    key={a.id}
                    item={a}
                    top={topo(ini)}
                    altura={Math.max(dur * PX_POR_MINUTO, 22)}
                    larguraColuna={larguraColuna}
                    aoAbrir={() => aoAbrir(a)}
                    previsao={(dx, dy) => {
                      const destino = destinoDoArraste({
                        dia,
                        inicioMin: ini,
                        duracaoMin: dur,
                        colunas: larguraColuna > 0 ? Math.round(dx / larguraColuna) : 0,
                        minutos: dy / PX_POR_MINUTO,
                        dias,
                        janela,
                      });
                      return destino;
                    }}
                    aoSoltar={(destino) => aoRemarcar({ item: a, ...destino })}
                    dias={dias}
                    diaOrigem={dia}
                    topoDe={topo}
                  />
                );
              })}

              {isHoje(dia) ? <LinhaDeAgora dia={dia} topoDe={topo} janela={janela} /> : null}
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <View
      className="mt-6"
      onLayout={(e: LayoutChangeEvent) => setLargura(Math.round(e.nativeEvent.layout.width))}
    >
      <Text className="mb-3 font-sans text-ui-sm text-texto-3">
        {ponteiroFino
          ? 'Clique para abrir. Arraste um horário para remarcar. Clique num espaço vazio para bloquear.'
          : 'Toque para abrir. Segure e arraste um horário para remarcar. Toque num espaço vazio para bloquear.'}
      </Text>
      {rola ? (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          {conteudo}
        </ScrollView>
      ) : (
        conteudo
      )}
    </View>
  );
}

function LinhaDeAgora({
  dia,
  topoDe,
  janela,
}: {
  dia: CalendarDate;
  topoDe: (m: number) => number;
  janela: { inicio: number; fim: number };
}) {
  const agora = minutosNoDia(new Date().toISOString(), dia);
  if (agora === null || agora < janela.inicio || agora > janela.fim) return null;
  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 flex-row items-center"
      style={{ top: topoDe(agora) - 4 }}
      accessibilityLabel={`Agora, ${horaDosMinutos(agora)}`}
    >
      <View className="h-2 w-2 rounded-full bg-cadeira" />
      <View className="h-px flex-1 bg-cadeira/70" />
    </View>
  );
}

function BlocoAtendimento({
  item,
  top,
  altura,
  larguraColuna,
  aoAbrir,
  previsao,
  aoSoltar,
  dias,
  diaOrigem,
  topoDe,
}: {
  item: Agendamento;
  top: number;
  altura: number;
  larguraColuna: number;
  aoAbrir: () => void;
  previsao: (dx: number, dy: number) => { dia: CalendarDate; inicioMin: number } | null;
  aoSoltar: (destino: { dia: CalendarDate; inicioMin: number }) => void;
  dias: CalendarDate[];
  diaOrigem: CalendarDate;
  topoDe: (m: number) => number;
}) {
  const arrastavel = podeRemarcar(item);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const ativo = useSharedValue(0);
  const [rotulo, setRotulo] = useState<string | null>(null);

  const voltar = () => {
    tx.value = 0;
    ty.value = 0;
    ativo.value = 0;
    setRotulo(null);
  };

  // Callbacks no JS (runOnJS): a conta do destino usa as funcoes da tela, e o
  // movimento e pequeno o bastante para nao precisar de worklet.
  let pan = Gesture.Pan().runOnJS(true).enabled(arrastavel);
  pan = ponteiroFino ? pan.minDistance(4) : pan.activateAfterLongPress(260);
  pan = pan
    .onStart(() => {
      ativo.value = 1;
    })
    .onUpdate((e) => {
      const destino = previsao(e.translationX, e.translationY);
      const alvo = destino ?? { dia: diaOrigem, inicioMin: -1 };
      // o bloco anda encaixado: na coluna e no horario em que vai cair
      const col = dias.indexOf(alvo.dia) - dias.indexOf(diaOrigem);
      tx.value = col * larguraColuna;
      ty.value = destino ? topoDe(destino.inicioMin) - top : 0;
      setRotulo(destino ? rotuloDoDestino(destino, dias.length > 1) : null);
    })
    .onEnd((e) => {
      const destino = previsao(e.translationX, e.translationY);
      voltar();
      if (destino) aoSoltar(destino);
    })
    .onFinalize(() => {
      if (ativo.value) voltar();
    });
  const toque = Gesture.Tap()
    .runOnJS(true)
    .onEnd((_e, ok) => {
      if (ok) aoAbrir();
    });
  const gesto = Gesture.Exclusive(pan, toque);

  const estilo = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
    zIndex: ativo.value ? 20 : 1,
    opacity: ativo.value ? 0.92 : 1,
  }));

  const final = item.status !== 'AGENDADO';
  const curto = altura < 40;
  const nome = primeiroNome(item.clienteNome) || item.clienteNome || '';

  return (
    <GestureDetector gesture={gesto}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${horaDosMinutosDoItem(item)}, ${item.clienteNome ?? ''}, ${item.servicoNome ?? ''}${arrastavel ? '. Arraste para remarcar' : ''}`}
        style={[
          { position: 'absolute', left: 3, right: 3, top, height: altura },
          Platform.OS === 'web' ? ({ cursor: arrastavel ? 'grab' : 'pointer' } as object) : null,
          estilo,
        ]}
      >
        <View
          className={cn(
            'flex-1 overflow-hidden rounded-[3px] border px-2',
            curto ? 'justify-center py-0' : 'py-1',
            final ? 'border-borda bg-borda/40' : 'border-latao/50 bg-superficie',
            !final && 'border-l-2 border-l-latao'
          )}
        >
          <Text
            className={cn('font-sans-semibold text-ui-xs', final ? 'text-texto-3' : 'text-texto')}
            numberOfLines={1}
          >
            {curto ? `${horaDosMinutosDoItem(item)} ${nome}` : nome}
          </Text>
          {!curto ? (
            <Text className="font-sans text-ui-xs text-texto-3" numberOfLines={altura > 70 ? 2 : 1}>
              {horaDosMinutosDoItem(item)} · {item.servicoNome ?? ''}
            </Text>
          ) : null}
        </View>
        {rotulo ? (
          <View className="absolute -top-7 left-0 rounded-[3px] bg-latao px-2 py-[2px]">
            <Text className="font-sans-semibold text-ui-xs text-fundo">{rotulo}</Text>
          </View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const horaDosMinutosDoItem = (a: Agendamento) => formatHora(a.inicio);

function rotuloDoDestino(d: { dia: CalendarDate; inicioMin: number }, comDia: boolean): string {
  const data = parseCalendarDate(d.dia);
  const dia = comDia && data ? `${nomeDiaSemana(data.getDay() as DiaSemana).slice(0, 3)} ` : '';
  return `${dia}${horaDosMinutos(d.inicioMin)}`;
}
