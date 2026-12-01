import type { Agendamento } from '@/api/types';

import { montarTimeline } from '../agenda';

const item = (
  id: string,
  inicio: string,
  fim: string,
  status: Agendamento['status'] = 'AGENDADO'
) => ({ id, inicio, fim, status, clienteNome: id }) as Agendamento;

// TZ dos testes: America/Sao_Paulo (UTC-3)
const manha = item('a', '2026-11-12T12:00:00Z', '2026-11-12T13:00:00Z'); // 09:00 - 10:00
const tarde = item('b', '2026-11-12T17:00:00Z', '2026-11-12T18:00:00Z'); // 14:00 - 15:00
const cancelado = item('c', '2026-11-12T19:00:00Z', '2026-11-12T20:00:00Z', 'CANCELADO');

describe('montarTimeline', () => {
  it('ordena, tira os cancelados e marca o vao entre atendimentos', () => {
    const blocos = montarTimeline([tarde, cancelado, manha]);
    expect(blocos.map((b) => b.tipo)).toEqual(['atendimento', 'vago', 'atendimento']);
    expect(blocos[1]!.hora).toBe('10:00');
  });

  it('sem `agora` nao ha linha de agora (outro dia)', () => {
    expect(montarTimeline([manha, tarde]).some((b) => b.tipo === 'agora')).toBe(false);
  });

  it('poe a linha de agora antes do vao que leva ao proximo atendimento', () => {
    const blocos = montarTimeline([manha, tarde], new Date('2026-11-12T14:30:00Z')); // 11:30
    expect(blocos.map((b) => b.tipo)).toEqual(['atendimento', 'agora', 'vago', 'atendimento']);
    expect(blocos[1]!.hora).toBe('11:30');
  });

  it('antes do primeiro atendimento, a linha abre o dia; depois do ultimo, fecha', () => {
    expect(montarTimeline([manha], new Date('2026-11-12T10:00:00Z'))[0]!.tipo).toBe('agora');
    const fim = montarTimeline([manha], new Date('2026-11-12T22:00:00Z'));
    expect(fim[fim.length - 1]!.tipo).toBe('agora');
  });
});

describe('montarTimeline com bloqueios', () => {
  const dia = '2026-11-12';
  const noDia = (inicio: number, fim: number, motivo = 'Intervalo', diaInteiro = false) => ({
    inicio,
    fim,
    diaInteiro,
    bloqueio: { id: `${inicio}`, motivo },
  });

  it('o bloqueio entra na ordem do horario, entre os atendimentos', () => {
    const blocos = montarTimeline([manha, tarde], undefined, [noDia(11 * 60 + 30, 12 * 60)], dia);
    expect(blocos.map((b) => b.tipo)).toEqual(['atendimento', 'vago', 'bloqueio', 'atendimento']);
    expect(blocos[2]!.hora).toBe('11:30');
  });

  it('o vao que o bloqueio cobre inteiro deixa de ser "Livre"', () => {
    const blocos = montarTimeline([manha, tarde], undefined, [noDia(10 * 60, 14 * 60)], dia);
    expect(blocos.map((b) => b.tipo)).toEqual(['atendimento', 'bloqueio', 'atendimento']);
  });

  it('bloqueio de dia inteiro vai no topo; o atendimento que ja estava marcado continua', () => {
    const blocos = montarTimeline([manha], undefined, [noDia(0, 1440, 'Feriado', true)], dia);
    expect(blocos.map((b) => b.tipo)).toEqual(['bloqueio', 'atendimento']);
    expect(blocos[0]!.hora).toBe('Dia');
  });

  it('bloqueio depois do ultimo atendimento fecha a lista', () => {
    const blocos = montarTimeline([manha], undefined, [noDia(18 * 60, 19 * 60)], dia);
    expect(blocos.map((b) => b.tipo)).toEqual(['atendimento', 'bloqueio']);
  });
});

describe('vao parcialmente bloqueado', () => {
  it('o "Livre" comeca depois do bloqueio que pega o comeco do vao', () => {
    const noDia = { inicio: 10 * 60, fim: 11 * 60, diaInteiro: false, bloqueio: { id: 'x' } };
    const blocos = montarTimeline([manha, tarde], undefined, [noDia], '2026-11-12');
    expect(blocos.map((b) => `${b.tipo} ${b.hora}`)).toEqual([
      'atendimento 09:00',
      'bloqueio 10:00',
      'vago 11:00',
      'atendimento 14:00',
    ]);
  });
});
