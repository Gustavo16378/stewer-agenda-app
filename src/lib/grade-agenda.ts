/**
 * Contas da agenda em grade (a visao "planilha": horas nas linhas, dias nas colunas) e
 * dos bloqueios dentro da agenda. Tudo puro, sem tela: e o que os testes cobrem.
 *
 * Minutos sao contados a partir da meia-noite LOCAL do dia da coluna (540 = 09:00).
 * Agendamento e bloqueio sao INSTANTES (ISO com offset): viram minutos do dia pelo
 * relogio do aparelho, igual ao resto da agenda.
 */
import type { Agendamento, Bloqueio, Disponibilidade } from '@/api/types';

import {
  cobreODiaInteiro,
  diaSemanaDe,
  instanteDe,
  minutosParaWallTime,
  parseCalendarDate,
  parseInstant,
  somaDias,
  wallTimeParaMinutos,
  type CalendarDate,
} from './datetime';

/** Cada linha da grade vale meia hora. */
export const MINUTOS_POR_LINHA = 30;
/** Arrastar encaixa de 15 em 15 minutos. */
export const PASSO_ARRASTE = 15;
/** Sem grade semanal nem atendimento, a grade mostra das 8h as 20h. */
export const JANELA_PADRAO = { inicio: 8 * 60, fim: 20 * 60 } as const;

const DIA = 24 * 60;

/** Inicio do dia LOCAL como Date (ou null para data invalida). */
function meiaNoite(dia: CalendarDate): Date | null {
  return parseCalendarDate(dia);
}

/** Minutos de `instante` contados da meia-noite local de `dia` (pode ser <0 ou >1440). */
export function minutosNoDia(instante: string | undefined, dia: CalendarDate): number | null {
  const d = parseInstant(instante);
  const zero = meiaNoite(dia);
  if (!d || !zero) return null;
  return Math.round((d.getTime() - zero.getTime()) / 60_000);
}

export interface TrechoDoDia {
  inicio: number;
  fim: number;
}

/** O trecho de um intervalo [inicio, fim) que cai dentro de `dia`, em minutos, ou null. */
export function trechoNoDia(
  inicio: string | undefined,
  fim: string | undefined,
  dia: CalendarDate
): TrechoDoDia | null {
  const a = minutosNoDia(inicio, dia);
  const b = minutosNoDia(fim, dia);
  if (a === null || b === null) return null;
  const i = Math.max(0, a);
  // bloqueio de "dia inteiro" e gravado ate 23:59: conta como o dia todo
  const f = Math.min(DIA, b >= DIA - 1 && a <= 0 ? DIA : b);
  return f > i ? { inicio: i, fim: f } : null;
}

export interface BloqueioNoDia extends TrechoDoDia {
  bloqueio: Bloqueio;
  /** cobre o dia inteiro (feriado, folga) */
  diaInteiro: boolean;
}

/** Os bloqueios que tocam `dia`, cortados nele, em ordem de inicio. */
export function bloqueiosDoDia(bloqueios: readonly Bloqueio[], dia: CalendarDate): BloqueioNoDia[] {
  const lista: BloqueioNoDia[] = [];
  for (const b of bloqueios) {
    const t = trechoNoDia(b.inicio, b.fim, dia);
    if (!t) continue;
    const diaInteiro =
      (t.inicio === 0 && t.fim === DIA) ||
      (!!b.inicio && !!b.fim && cobreODiaInteiro(b.inicio, b.fim));
    lista.push({ ...t, bloqueio: b, diaInteiro });
  }
  return lista.sort((x, y) => x.inicio - y.inicio);
}

/** O bloqueio de dia inteiro deste dia, se houver (o dia fica todo indisponivel). */
export function bloqueioDoDiaInteiro(
  bloqueios: readonly Bloqueio[],
  dia: CalendarDate
): BloqueioNoDia | null {
  return bloqueiosDoDia(bloqueios, dia).find((b) => b.diaInteiro) ?? null;
}

/** Faixas de trabalho de cada dia, em minutos: o que fica claro na grade (fora disso, sombreado). */
export function expedienteDoDia(
  faixas: readonly Disponibilidade[],
  dia: CalendarDate
): TrechoDoDia[] {
  const ds = diaSemanaDe(dia);
  return faixas
    .filter((f) => f.diaSemana === ds)
    .map((f) => ({
      inicio: wallTimeParaMinutos(f.horaInicio) ?? 0,
      fim: wallTimeParaMinutos(f.horaFim) ?? 0,
    }))
    .filter((f) => f.fim > f.inicio)
    .sort((a, b) => a.inicio - b.inicio);
}

/**
 * Das tantas as tantas a grade vai: o menor inicio e o maior fim entre o expediente dos
 * dias mostrados e os atendimentos e bloqueios (parciais) deles, arredondado para a meia
 * hora. Nada aparece cortado fora da grade.
 */
export function janelaDaGrade(
  dias: readonly CalendarDate[],
  faixas: readonly Disponibilidade[],
  agendamentos: readonly Agendamento[],
  bloqueios: readonly Bloqueio[]
): TrechoDoDia {
  let inicio = Infinity;
  let fim = -Infinity;
  const juntar = (t: TrechoDoDia | null) => {
    if (!t) return;
    inicio = Math.min(inicio, t.inicio);
    fim = Math.max(fim, t.fim);
  };
  for (const dia of dias) {
    expedienteDoDia(faixas, dia).forEach(juntar);
    for (const a of agendamentos) {
      if (a.status === 'CANCELADO') continue;
      juntar(trechoNoDia(a.inicio, a.fim, dia));
    }
    // bloqueio de dia inteiro nao estica a grade para a madrugada
    bloqueiosDoDia(bloqueios, dia)
      .filter((b) => !b.diaInteiro)
      .forEach(juntar);
  }
  if (!Number.isFinite(inicio)) return { ...JANELA_PADRAO };
  const passo = MINUTOS_POR_LINHA;
  return {
    inicio: Math.max(0, Math.floor(inicio / passo) * passo),
    fim: Math.min(DIA, Math.ceil(fim / passo) * passo),
  };
}

/**
 * Onde o agendamento cai ao ser solto: `colunas` dias para o lado e `minutos` para cima
 * ou para baixo, encaixado de 15 em 15, sem sair da grade (nem pelo comeco nem pelo fim).
 * Devolve null se nao mudou nada.
 */
export function destinoDoArraste(params: {
  dia: CalendarDate;
  inicioMin: number;
  duracaoMin: number;
  colunas: number;
  minutos: number;
  dias: readonly CalendarDate[];
  janela: TrechoDoDia;
}): { dia: CalendarDate; inicioMin: number } | null {
  const { dia, inicioMin, duracaoMin, colunas, minutos, dias, janela } = params;
  const i = dias.indexOf(dia);
  const novoIndice = Math.min(dias.length - 1, Math.max(0, (i < 0 ? 0 : i) + colunas));
  const novoDia = dias[novoIndice] ?? dia;
  const encaixado = Math.round((inicioMin + minutos) / PASSO_ARRASTE) * PASSO_ARRASTE;
  const maximo = Math.max(janela.inicio, janela.fim - duracaoMin);
  const novoInicio = Math.min(maximo, Math.max(janela.inicio, encaixado));
  if (novoDia === dia && novoInicio === inicioMin) return null;
  return { dia: novoDia, inicioMin: novoInicio };
}

/** Dia + minutos do dia -> instante ISO (o `inicio` que a API espera). */
export function instanteNaGrade(dia: CalendarDate, minutos: number): string | null {
  if (minutos >= DIA) {
    const amanha = somaDias(dia, 1);
    return amanha ? instanteNaGrade(amanha, minutos - DIA) : null;
  }
  const hora = minutosParaWallTime(minutos);
  return hora ? instanteDe(dia, hora) : null;
}

/** 630 -> "10:30" (minutos do dia para a tela). */
export function horaDosMinutos(minutos: number): string {
  return minutosParaWallTime(Math.min(DIA, Math.max(0, minutos))) ?? '';
}

/** Da para arrastar? So o que ainda vai acontecer e continua marcado (a API recusa o resto). */
export function podeRemarcar(a: Agendamento, agora: number = Date.now()): boolean {
  const inicio = parseInstant(a.inicio)?.getTime();
  return a.status === 'AGENDADO' && inicio !== undefined && inicio > agora;
}
