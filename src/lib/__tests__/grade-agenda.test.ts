import type { Agendamento, Bloqueio, Disponibilidade } from '@/api/types';

import {
  bloqueioDoDiaInteiro,
  bloqueiosDoDia,
  destinoDoArraste,
  expedienteDoDia,
  horaDosMinutos,
  instanteNaGrade,
  janelaDaGrade,
  JANELA_PADRAO,
  minutosNoDia,
  podeRemarcar,
  trechoNoDia,
} from '../grade-agenda';

// TZ dos testes: America/Sao_Paulo (UTC-3). 12:00Z = 09:00 local.
const DIA = '2026-12-02'; // quarta
const bloqueio = (inicio: string, fim: string, motivo?: string): Bloqueio => ({
  id: `${inicio}-${fim}`,
  inicio,
  fim,
  ...(motivo ? { motivo } : {}),
});
const ag = (
  inicio: string,
  fim: string,
  status: Agendamento['status'] = 'AGENDADO'
): Agendamento => ({
  id: inicio,
  inicio,
  fim,
  status,
  duracaoMinutos: (Date.parse(fim) - Date.parse(inicio)) / 60_000,
});
const faixa = (diaSemana: number, horaInicio: string, horaFim: string): Disponibilidade => ({
  diaSemana,
  horaInicio,
  horaFim,
});

describe('minutos do dia', () => {
  it('conta da meia-noite local', () => {
    expect(minutosNoDia('2026-12-02T12:00:00Z', DIA)).toBe(9 * 60);
    expect(minutosNoDia('2026-12-02T14:30:00Z', DIA)).toBe(11 * 60 + 30);
  });

  it('corta o trecho que cai no dia (bloqueio de varios dias)', () => {
    expect(trechoNoDia('2026-12-01T20:00:00Z', '2026-12-03T15:00:00Z', DIA)).toEqual({
      inicio: 0,
      fim: 24 * 60,
    });
    expect(trechoNoDia('2026-12-03T12:00:00Z', '2026-12-03T13:00:00Z', DIA)).toBeNull();
  });

  it('volta de minutos para instante, inclusive meia-noite do dia seguinte', () => {
    expect(instanteNaGrade(DIA, 10 * 60 + 30)).toBe(new Date(2026, 11, 2, 10, 30).toISOString());
    expect(instanteNaGrade(DIA, 24 * 60)).toBe(new Date(2026, 11, 3, 0, 0).toISOString());
    expect(horaDosMinutos(630)).toBe('10:30');
  });
});

describe('bloqueios no dia', () => {
  const almoco = bloqueio('2026-12-02T14:30:00Z', '2026-12-02T15:00:00Z', 'Intervalo'); // 11:30-12:00
  // feriado gravado como o painel grava: 00:00 a 23:59 locais
  const feriado = bloqueio('2026-12-02T03:00:00Z', '2026-12-03T02:59:00Z', 'Feriado');

  it('lista so os que tocam o dia, em ordem, com os minutos cortados', () => {
    const outroDia = bloqueio('2026-12-05T12:00:00Z', '2026-12-05T13:00:00Z');
    const lista = bloqueiosDoDia([outroDia, almoco], DIA);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ inicio: 690, fim: 720, diaInteiro: false });
  });

  it('00:00 a 23:59 conta como o dia inteiro', () => {
    const [f] = bloqueiosDoDia([feriado], DIA);
    expect(f).toMatchObject({ inicio: 0, fim: 1440, diaInteiro: true });
    expect(bloqueioDoDiaInteiro([almoco, feriado], DIA)?.bloqueio.motivo).toBe('Feriado');
    expect(bloqueioDoDiaInteiro([almoco], DIA)).toBeNull();
  });
});

describe('janela da grade', () => {
  const faixas = [
    faixa(3, '09:00', '12:00'),
    faixa(3, '13:00', '19:00'),
    faixa(6, '08:00', '13:00'),
  ];

  it('expediente do dia vem da grade semanal daquele dia da semana', () => {
    expect(expedienteDoDia(faixas, DIA)).toEqual([
      { inicio: 540, fim: 720 },
      { inicio: 780, fim: 1140 },
    ]);
  });

  it('vai do menor inicio ao maior fim do expediente', () => {
    expect(janelaDaGrade([DIA], faixas, [], [])).toEqual({ inicio: 540, fim: 1140 });
  });

  it('estica para caber atendimento fora do expediente, arredondando para a meia hora', () => {
    const tarde = ag('2026-12-02T22:10:00Z', '2026-12-02T22:50:00Z'); // 19:10-19:50
    expect(janelaDaGrade([DIA], faixas, [tarde], [])).toEqual({ inicio: 540, fim: 1200 });
  });

  it('cancelado e bloqueio de dia inteiro nao esticam a grade', () => {
    const cancelado = ag('2026-12-02T09:00:00Z', '2026-12-02T10:00:00Z', 'CANCELADO');
    const feriado = bloqueio('2026-12-02T03:00:00Z', '2026-12-03T02:59:00Z');
    expect(janelaDaGrade([DIA], faixas, [cancelado], [feriado])).toEqual({
      inicio: 540,
      fim: 1140,
    });
  });

  it('sem nada, das 8h as 20h', () => {
    expect(janelaDaGrade([DIA], [], [], [])).toEqual(JANELA_PADRAO);
  });
});

describe('arrastar para remarcar', () => {
  const dias = ['2026-11-30', '2026-12-01', DIA, '2026-12-03'];
  const janela = { inicio: 540, fim: 1140 };
  const base = { dia: DIA, inicioMin: 600, duracaoMin: 60, dias, janela };

  it('encaixa de 15 em 15 minutos', () => {
    expect(destinoDoArraste({ ...base, colunas: 0, minutos: 37 })).toEqual({
      dia: DIA,
      inicioMin: 630,
    });
    expect(destinoDoArraste({ ...base, colunas: 0, minutos: -22 })).toEqual({
      dia: DIA,
      inicioMin: 585,
    });
  });

  it('troca de dia pelas colunas, sem sair da semana', () => {
    expect(destinoDoArraste({ ...base, colunas: -2, minutos: 0 })).toEqual({
      dia: '2026-11-30',
      inicioMin: 600,
    });
    expect(destinoDoArraste({ ...base, colunas: 9, minutos: 0 })?.dia).toBe('2026-12-03');
  });

  it('nao passa do comeco nem deixa o fim cair fora da grade', () => {
    expect(destinoDoArraste({ ...base, colunas: 0, minutos: -500 })?.inicioMin).toBe(540);
    expect(destinoDoArraste({ ...base, colunas: 0, minutos: 999 })?.inicioMin).toBe(1080);
  });

  it('soltou no mesmo lugar: nada a fazer', () => {
    expect(destinoDoArraste({ ...base, colunas: 0, minutos: 5 })).toBeNull();
  });

  it('so remarca o que ainda vai acontecer e continua marcado', () => {
    const agora = Date.parse('2026-12-02T13:00:00Z');
    expect(podeRemarcar(ag('2026-12-02T14:00:00Z', '2026-12-02T15:00:00Z'), agora)).toBe(true);
    expect(podeRemarcar(ag('2026-12-02T12:00:00Z', '2026-12-02T13:00:00Z'), agora)).toBe(false);
    expect(
      podeRemarcar(ag('2026-12-02T14:00:00Z', '2026-12-02T15:00:00Z', 'CONCLUIDO'), agora)
    ).toBe(false);
  });
});
