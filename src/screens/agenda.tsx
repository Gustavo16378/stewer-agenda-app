/**
 * [10 Agenda do dia] — tab AGENDA do PROFISSIONAL e do ADMIN que tambem atende.
 *
 * O ADMIN ve a agenda da propria ficha de profissional. Sem ficha, a tela explica onde
 * criar em vez de mostrar uma agenda vazia que parece "sem clientes".
 *
 * Layout literal do frame 10: `padding:40px 28px 0`; eyebrow "AGENDA · HOJE" + titulo
 * Playfair 27 ("Terça, 1 de setembro") a esquerda, setas ‹ › (15px) a direita; linha
 * "4 ATENDIMENTOS · 09:00 — 19:00" (9px .2em ink@.45, `margin-top:14px`); timeline com
 * `gap:10px` a partir de `margin-top:28px`: calha de 44px com a hora (10px 600 .1em) e o
 * bloco — atendimento (fundo `surface`, borda `divider`, `padding:15px 18px`: nome 14px,
 * servico em caps 8.5/.18em, duracao "60 MIN" a direita) ou vaga tracejada "DISPONÍVEL".
 *
 * Dados:
 *   agenda <- GET /agendamentos/agenda?data=   (PROFISSIONAL nao manda profissionalId:
 *             a API usa a ficha do token)
 *   grade  <- GET /profissionais/{id}/disponibilidade (so para a faixa "09:00 — 19:00"
 *             da linha de resumo; e hora de parede, exibida como esta)
 *
 * `data` e o dia de calendario LOCAL: comeca em hoje e anda com somaDias.
 *
 * Redesenho (nov/2026): alem do dia, a semana (lista por dia) e o mes (calendario com
 * quantos atendimentos tem em cada dia), num pedido so (GET /agendamentos/agenda/periodo).
 * "Escolher data" abre o calendario para pular direto para qualquer dia, e o horario que
 * ja comecou ganha os botoes Atendido e Faltou para dar baixa ali mesmo.
 *
 * O que a tela mostra de "DISPONÍVEL" e o vao entre dois atendimentos consecutivos —
 * derivado dos proprios instantes da agenda. A tag "PRIMEIRA VISITA" vem da API
 * (`primeiraVisita` no agendamento da agenda do dia).
 *
 * Visoes (dez/2026): Dia e Semana tem tres jeitos de ver, que ficam lembrados no aparelho:
 *   Detalhada  os cartoes de sempre, com a baixa ali mesmo;
 *   Resumida   uma linha por horario, para bater o olho no dia ou na semana;
 *   Grade      a planilha (components/agenda/GradeAgenda): horas nas linhas, dias nas
 *              colunas, arrastar o atendimento remarca (com confirmacao).
 *
 * Bloqueios (dez/2026): o horario bloqueado aparece em todas as visoes e da para bloquear
 * dali mesmo (botao "Bloquear horario", "Bloquear este horario" no atendimento, toque num
 * vazio da grade). Bloquear nao cancela quem ja marcou: so fecha o horario para marcacoes
 * novas. Ver components/agenda/Bloqueios.
 *
 * DESVIO: o design nao deu a equipe nenhuma tab de perfil. A acao CONTA (dados, senha,
 * tema, sair) mora aqui, discreta, no cabecalho.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import {
  useAgendaDoDia,
  useAgendaDoPeriodo,
  useBloqueios,
  useDisponibilidade,
  useMeuProfissional,
  useRemarcar,
  useSemearAgendamento,
} from '@/api/hooks';
import { ROTULO_STATUS, type Agendamento, type Bloqueio } from '@/api/types';
import { useAuth } from '@/auth/auth-context';
import { Baixa } from '@/components/agenda/Baixa';
import {
  LinhaBloqueio,
  ModalBloqueio,
  useLiberarBloqueio,
  type PedidoDeBloqueio,
} from '@/components/agenda/Bloqueios';
import { CalendarioMes } from '@/components/agenda/CalendarioMes';
import { GradeAgenda, type Remarcacao } from '@/components/agenda/GradeAgenda';
import { BotaoAtelie } from '@/components/atelie/base';
import { AtalhoDoPerfil } from '@/components/ui/atalho-perfil';
import { Carregando, EstadoErro, EstadoVazio } from '@/components/ui/estados';
import { IconeDaAba } from '@/components/ui/icones-abas';
import { TelaRolavel } from '@/components/ui/tela';
import { cn } from '@/lib/cn';
import { confirmar } from '@/lib/confirmar';
import {
  calendarDateDoInstante,
  comparaWallTime,
  diaPorExtenso,
  diaSemanaDe,
  formatHora,
  formatWallTime,
  hojeCalendarDate,
  isHoje,
  nomeDiaSemana,
  parseCalendarDate,
  parseInstant,
  somaDias,
  wallTimeParaMinutos,
  type CalendarDate,
  type DiaSemana,
} from '@/lib/datetime';
import {
  bloqueioDoDiaInteiro,
  bloqueiosDoDia,
  horaDosMinutos,
  instanteNaGrade,
  minutosNoDia,
  type BloqueioNoDia,
} from '@/lib/grade-agenda';
import { formatDuracao } from '@/lib/money';
import { andarPeriodo, diasEntre, periodoDe } from '@/lib/periodo';
import { useLayoutLargo } from '@/lib/responsivo';
import { useCores } from '@/theme/theme-context';

type Modo = 'dia' | 'semana' | 'mes';
const MODOS: { chave: Modo; rotulo: string }[] = [
  { chave: 'dia', rotulo: 'Dia' },
  { chave: 'semana', rotulo: 'Semana' },
  { chave: 'mes', rotulo: 'Mês' },
];
export type Visao = 'detalhada' | 'resumida' | 'grade';
const VISOES: { chave: Visao; rotulo: string }[] = [
  { chave: 'detalhada', rotulo: 'Detalhada' },
  { chave: 'resumida', rotulo: 'Resumida' },
  { chave: 'grade', rotulo: 'Grade' },
];
const CHAVE_VISAO = 'agenda.visao';
const ehVisao = (v: unknown): v is Visao => VISOES.some((x) => x.chave === v);

const conta = (a: Agendamento) => a.status === 'AGENDADO' || a.status === 'CONCLUIDO';

export type Bloco =
  | { tipo: 'atendimento'; hora: string; item: Agendamento }
  | { tipo: 'vago'; hora: string; chave: string }
  | { tipo: 'agora'; hora: string }
  | { tipo: 'bloqueio'; hora: string; item: BloqueioNoDia };

/**
 * Ordena por inicio e insere um bloco "vago" em cada intervalo entre atendimentos. Com
 * `agora` (so na agenda de hoje), poe a linha de agora antes do primeiro atendimento
 * que ainda nao comecou: o Stewer bate o olho e sabe quem e o proximo.
 *
 * Com os bloqueios do dia (e o `dia`), cada um entra na ordem do horario. O vao que um
 * bloqueio cobre inteiro deixa de aparecer como "Livre": nao esta livre.
 */
export function montarTimeline(
  agenda: Agendamento[],
  agora?: Date,
  bloqueios: BloqueioNoDia[] = [],
  dia?: CalendarDate
): Bloco[] {
  const base = timelineSemBloqueios(agenda, agora);
  if (!dia || bloqueios.length === 0) return base;

  const inicioDe = (b: Bloco): number | null =>
    b.tipo === 'atendimento' ? inicioDoBloco(b, dia) : null;

  // o vao comeca onde terminam os bloqueios que pegam o comeco dele; coberto inteiro, some
  const semVagosBloqueados: Bloco[] = [];
  base.forEach((b, i) => {
    if (b.tipo !== 'vago') return semVagosBloqueados.push(b);
    const antes = base[i - 1];
    const depois = base.slice(i + 1).find((x) => x.tipo === 'atendimento');
    let de = antes?.tipo === 'atendimento' ? minutosNoDia(antes.item.fim, dia) : null;
    const ate = depois ? inicioDe(depois) : null;
    if (de === null || ate === null) return semVagosBloqueados.push(b);
    for (let mudou = true; mudou;) {
      mudou = false;
      for (const x of bloqueios) {
        if (x.inicio <= de && x.fim > de) {
          de = x.fim;
          mudou = true;
        }
      }
    }
    if (de < ate) semVagosBloqueados.push({ ...b, hora: horaDosMinutos(de) });
  });

  const resultado = [...semVagosBloqueados];
  for (const b of [...bloqueios].sort((x, y) => x.inicio - y.inicio)) {
    const bloco: Bloco = {
      tipo: 'bloqueio',
      hora: b.diaInteiro ? 'Dia' : horaDosMinutos(b.inicio),
      item: b,
    };
    // antes do primeiro bloco que comeca depois dele (dia inteiro vai no topo); no mesmo
    // minuto de um atendimento, logo depois dele (o "Bloquear este horario" daquele cliente)
    const i = b.diaInteiro
      ? 0
      : resultado.findIndex((x) => (inicioDoBloco(x, dia) ?? -1) > b.inicio);
    if (i === -1) resultado.push(bloco);
    else resultado.splice(i, 0, bloco);
  }
  return resultado;
}

/** Minuto do dia em que o bloco comeca (o vao e a linha de agora guardam "HH:mm"). */
function inicioDoBloco(b: Bloco, dia: CalendarDate): number | null {
  if (b.tipo === 'atendimento') return minutosNoDia(b.item.inicio, dia);
  if (b.tipo === 'bloqueio') return b.item.inicio;
  return wallTimeParaMinutos(b.hora);
}

function timelineSemBloqueios(agenda: Agendamento[], agora?: Date): Bloco[] {
  const ativos = agenda
    .filter((a) => a.status !== 'CANCELADO' && a.inicio)
    .sort(
      (a, b) => (parseInstant(a.inicio)?.getTime() ?? 0) - (parseInstant(b.inicio)?.getTime() ?? 0)
    );

  const blocos: Bloco[] = [];
  ativos.forEach((item, i) => {
    blocos.push({ tipo: 'atendimento', hora: formatHora(item.inicio), item });
    const proximo = ativos[i + 1];
    const fim = parseInstant(item.fim);
    const inicioProximo = proximo ? parseInstant(proximo.inicio) : null;
    if (fim && inicioProximo && inicioProximo.getTime() > fim.getTime()) {
      blocos.push({ tipo: 'vago', hora: formatHora(item.fim), chave: `vago-${item.id}` });
    }
  });
  if (agora) {
    const i = blocos.findIndex(
      (b) =>
        b.tipo === 'atendimento' && (parseInstant(b.item.inicio)?.getTime() ?? 0) > agora.getTime()
    );
    const marca: Bloco = { tipo: 'agora', hora: formatHora(agora.toISOString()) };
    if (i === -1) blocos.push(marca);
    else blocos.splice(i > 0 && blocos[i - 1]?.tipo === 'vago' ? i - 1 : i, 0, marca);
  }
  return blocos;
}

export default function AgendaDoDia() {
  const router = useRouter();
  const { role } = useAuth();
  const semear = useSemearAgendamento();
  const [data, setData] = useState<CalendarDate>(() => hojeCalendarDate());
  const [modo, setModo] = useState<Modo>('dia');
  const [escolhendo, setEscolhendo] = useState(false);
  const [mesDoSeletor, setMesDoSeletor] = useState<CalendarDate>(data);
  const [visao, setVisaoLocal] = useState<Visao>('detalhada');
  const [pedidoBloqueio, setPedidoBloqueio] = useState<PedidoDeBloqueio | null>(null);
  // tocar num vazio da grade: o mesmo lugar oferece marcar um cliente
  const [doVazio, setDoVazio] = useState(false);

  // a visao escolhida fica lembrada no aparelho
  useEffect(() => {
    AsyncStorage.getItem(CHAVE_VISAO)
      .then((v) => ehVisao(v) && setVisaoLocal(v))
      .catch(() => undefined);
  }, []);
  function setVisao(v: Visao) {
    setVisaoLocal(v);
    void AsyncStorage.setItem(CHAVE_VISAO, v).catch(() => undefined);
  }

  const { profissional, isLoading: carregandoFicha } = useMeuProfissional();
  // PROFISSIONAL: a API usa a ficha do token. ADMIN: manda a propria ficha.
  const profId = role === 'ADMIN' ? profissional?.id : undefined;
  const agenda = useAgendaDoDia(data, profId);
  const semFicha = role === 'ADMIN' && !carregandoFicha && !profissional;
  const grade = useDisponibilidade(profissional?.id);
  const bloqueios = useBloqueios(profissional?.id);
  const liberar = useLiberarBloqueio(profissional?.id);
  const remarcar = useRemarcar();

  const periodo = useMemo(() => periodoDe(modo === 'dia' ? 'dia' : modo, data), [modo, data]);
  const doPeriodo = useAgendaDoPeriodo(periodo.de, periodo.ate, profId, modo !== 'dia');
  // contagem por dia para o calendario do seletor de data (mes que esta aberto nele)
  const mesSeletor = useMemo(() => periodoDe('mes', mesDoSeletor), [mesDoSeletor]);
  const doMesSeletor = useAgendaDoPeriodo(mesSeletor.de, mesSeletor.ate, profId, escolhendo);

  const hoje = isHoje(data);
  const bloqueiosHoje = useMemo(
    () => bloqueiosDoDia(bloqueios.data ?? [], data),
    [bloqueios.data, data]
  );
  const blocos = useMemo(
    () => montarTimeline(agenda.data ?? [], hoje ? new Date() : undefined, bloqueiosHoje, data),
    [agenda.data, hoje, bloqueiosHoje, data]
  );
  const cancelados = useMemo(
    () => (agenda.data ?? []).filter((a) => a.status === 'CANCELADO'),
    [agenda.data]
  );
  const totalAtendimentos = blocos.filter((b) => b.tipo === 'atendimento').length;

  // faixa do dia da semana na grade (hora de parede, exibida como esta)
  const faixaDoDia = useMemo(() => {
    const ds = diaSemanaDe(data);
    const faixas = (grade.data ?? []).filter((f) => f.diaSemana === ds);
    if (faixas.length === 0) return null;
    const inicios = faixas.map((f) => f.horaInicio ?? '').sort(comparaWallTime);
    const fins = faixas.map((f) => f.horaFim ?? '').sort(comparaWallTime);
    return `${formatWallTime(inicios[0])} às ${formatWallTime(fins[fins.length - 1])}`;
  }, [grade.data, data]);

  function abrir(item: Agendamento) {
    semear(item);
    router.push({
      pathname: '/agendamento/[id]',
      params: { id: item.id ?? '', origem: 'agenda', data },
    } as never);
  }

  function bloquearAtendimento(item: Agendamento) {
    const dia = calendarDateDoInstante(item.inicio);
    if (!dia) return;
    setDoVazio(false);
    setPedidoBloqueio({
      dia,
      das: formatHora(item.inicio),
      ate: formatHora(item.fim),
      aviso: `O horário de ${item.clienteNome ?? 'quem marcou'} continua marcado. O bloqueio só impede que outra pessoa marque nesse horário.`,
    });
  }

  function bloquearVazio(dia: CalendarDate, minuto: number) {
    setDoVazio(true);
    setPedidoBloqueio({ dia, das: horaDosMinutos(minuto), ate: horaDosMinutos(minuto + 30) });
  }

  function confirmarRemarcacao({ item, dia, inicioMin }: Remarcacao) {
    const inicio = instanteNaGrade(dia, inicioMin);
    if (!inicio || !item.id) return;
    const de = `${diaCurto(calendarDateDoInstante(item.inicio))} às ${formatHora(item.inicio)}`;
    const para = `${diaCurto(dia)} às ${horaDosMinutos(inicioMin)}`;
    confirmar(`Remarcar ${item.clienteNome ?? 'o atendimento'}?`, `De ${de} para ${para}.`, {
      textoConfirmar: 'Remarcar',
      aoConfirmar: () => remarcar.mutate({ id: item.id!, inicio }),
    });
  }

  function andar(delta: number) {
    if (modo === 'dia') {
      const novo = somaDias(data, delta);
      if (novo) setData(novo);
    } else {
      setData(andarPeriodo(modo, data, delta));
    }
  }

  const cores = useCores();
  const largo = useLayoutLargo();

  function abrirDia(dia: CalendarDate) {
    setData(dia);
    setModo('dia');
    setEscolhendo(false);
  }

  const dataDate = parseCalendarDate(data);
  const semana = dataDate ? nomeDiaSemana(dataDate.getDay() as DiaSemana) : '';
  const titulo =
    modo === 'dia'
      ? hoje
        ? 'Hoje'
        : semana
      : modo === 'semana'
        ? 'Semana'
        : periodo.rotulo.split(' de ')[0];
  const subtitulo =
    modo === 'dia'
      ? dataDate
        ? diaPorExtenso(data).split(', ')[1]
        : ''
      : modo === 'semana'
        ? periodo.rotulo
        : periodo.rotulo.split(' de ')[1];
  const noPeriodoAtual =
    modo === 'dia' ? hoje : periodo.de <= hojeCalendarDate() && hojeCalendarDate() <= periodo.ate;

  // semana e mes: os horarios agrupados por dia
  const porDia = useMemo(() => {
    const mapa = new Map<CalendarDate, Agendamento[]>();
    for (const a of doPeriodo.data ?? []) {
      const dia = calendarDateDoInstante(a.inicio);
      if (!dia) continue;
      mapa.set(dia, [...(mapa.get(dia) ?? []), a]);
    }
    return mapa;
  }, [doPeriodo.data]);
  const contagemDe = (mapa: Map<CalendarDate, Agendamento[]>) =>
    new Map([...mapa].map(([d, l]) => [d, l.filter(conta).length] as const));
  const contagemSeletor = useMemo(() => {
    const mapa = new Map<CalendarDate, Agendamento[]>();
    for (const a of doMesSeletor.data ?? []) {
      const dia = calendarDateDoInstante(a.inicio);
      if (dia) mapa.set(dia, [...(mapa.get(dia) ?? []), a]);
    }
    return contagemDe(mapa);
  }, [doMesSeletor.data]);
  const totalPeriodo = (doPeriodo.data ?? []).filter(conta).length;

  const carregando = modo === 'dia' ? agenda.isLoading : doPeriodo.isLoading;
  const erro = modo === 'dia' ? agenda.error : doPeriodo.error;
  const recarregar = () => {
    void (modo === 'dia' ? agenda.refetch() : doPeriodo.refetch());
    void bloqueios.refetch();
  };
  const diasDaSemana = useMemo(() => diasEntre(periodo.de, periodo.ate), [periodo.de, periodo.ate]);
  const diaBloqueado = useMemo(
    () => bloqueioDoDiaInteiro(bloqueios.data ?? [], data),
    [bloqueios.data, data]
  );

  return (
    <TelaRolavel
      insetInferior={false}
      refreshControl={
        <RefreshControl
          refreshing={modo === 'dia' ? agenda.isRefetching : doPeriodo.isRefetching}
          onRefresh={recarregar}
        />
      }
    >
      <View className="pt-10">
        <View className="flex-row items-center justify-between">
          <Text className="font-sans-medium text-ui-sm text-texto-3">Sua agenda</Text>
          <AtalhoDoPerfil aoTocar={() => router.push('/conta' as never)} />
        </View>

        <View className="mt-1 flex-row items-end justify-between gap-3">
          <View className="flex-1">
            <Text accessibilityRole="header" className="font-display text-ds-48 text-texto">
              {titulo}
            </Text>
            <Text className="mt-1 font-sans text-ui-lg text-texto-2">{subtitulo}</Text>
          </View>
          <View className="flex-row items-center gap-2 pb-1">
            {noPeriodoAtual ? null : (
              <BotaoAtelie
                variante="texto"
                titulo="Hoje"
                onPress={() => setData(hojeCalendarDate())}
              />
            )}
            <Seta
              direcao={-1}
              aoTocar={() => andar(-1)}
              rotulo={
                modo === 'dia'
                  ? 'Dia anterior'
                  : modo === 'semana'
                    ? 'Semana anterior'
                    : 'Mês anterior'
              }
            />
            <Seta
              direcao={1}
              aoTocar={() => andar(1)}
              rotulo={
                modo === 'dia'
                  ? 'Próximo dia'
                  : modo === 'semana'
                    ? 'Próxima semana'
                    : 'Próximo mês'
              }
            />
          </View>
        </View>

        <BotaoAtelie
          className="mt-5"
          titulo="Marcar horário para um cliente"
          onPress={() => router.push('/novo-agendamento/cliente' as never)}
        />
        <BotaoAtelie
          className="mt-3"
          variante="contorno"
          titulo="Registrar atendimento já feito"
          onPress={() =>
            router.push({
              pathname: '/novo-agendamento/cliente',
              params: { jaAtendido: '1' },
            } as never)
          }
        />

        <View className="mt-5 flex-row items-center gap-2">
          <View className="flex-1 flex-row gap-2" accessibilityRole="radiogroup">
            {MODOS.map((m) => {
              const on = modo === m.chave;
              return (
                <Pressable
                  key={m.chave}
                  onPress={() => setModo(m.chave)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  className={cn(
                    'flex-1 items-center rounded-full border py-[10px]',
                    on ? 'border-latao bg-latao' : 'border-borda'
                  )}
                >
                  <Text
                    className={cn(
                      'font-sans-semibold text-ui-sm',
                      on ? 'text-fundo' : 'text-texto-2'
                    )}
                  >
                    {m.rotulo}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            onPress={() => {
              setMesDoSeletor(data);
              setEscolhendo(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Escolher data"
            className="h-11 flex-row items-center justify-center gap-2 rounded-full border border-latao px-3"
            style={({ pressed }) => (pressed ? { opacity: 0.6 } : null)}
          >
            <IconeDaAba rota="agenda" cor={cores.gold} tamanho={20} />
            {/* no celular so o calendario: o texto apertava os tres botoes do lado */}
            {largo ? (
              <Text className="font-sans-semibold text-ui-sm text-latao">Escolher data</Text>
            ) : null}
          </Pressable>
        </View>

        {modo !== 'mes' ? (
          <View className="mt-3 flex-row items-center gap-2">
            <View
              className="flex-1 flex-row rounded-full border border-borda p-[3px]"
              accessibilityRole="radiogroup"
            >
              {VISOES.map((v) => {
                const on = visao === v.chave;
                return (
                  <Pressable
                    key={v.chave}
                    onPress={() => setVisao(v.chave)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`Visão ${v.rotulo.toLowerCase()}`}
                    className={cn(
                      'flex-1 items-center rounded-full py-[7px]',
                      on && 'bg-superficie'
                    )}
                  >
                    <Text
                      className={cn(
                        'font-sans-medium text-ui-sm',
                        on ? 'text-texto' : 'text-texto-3'
                      )}
                    >
                      {v.rotulo}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <View className="mt-4 flex-row flex-wrap items-center justify-between gap-x-3">
          <Text className="flex-shrink font-sans text-ui text-texto-2">
            {modo === 'dia'
              ? diaBloqueado
                ? 'Dia bloqueado'
                : `${totalAtendimentos === 0 ? 'Nenhum atendimento' : `${totalAtendimentos} ${totalAtendimentos === 1 ? 'atendimento' : 'atendimentos'}`}${faixaDoDia ? `, das ${faixaDoDia}` : ''}`
              : `${totalPeriodo === 0 ? 'Nenhum atendimento' : `${totalPeriodo} ${totalPeriodo === 1 ? 'atendimento' : 'atendimentos'}`} ${modo === 'semana' ? 'na semana' : 'no mês'}`}
          </Text>
          {profissional && !semFicha ? (
            <BotaoAtelie
              variante="texto"
              titulo="Bloquear horário"
              accessibilityLabel="Bloquear um horário ou um dia"
              onPress={() => {
                setDoVazio(false);
                // no dia, o dia aberto; na semana, hoje se for esta semana, senao a segunda
                const hojeAgora = hojeCalendarDate();
                const naSemana = periodo.de <= hojeAgora && hojeAgora <= periodo.ate;
                setPedidoBloqueio({
                  dia: modo === 'dia' ? data : naSemana ? hojeAgora : periodo.de,
                });
              }}
            />
          ) : null}
        </View>

        {remarcar.error ? (
          <Text className="mt-3 font-sans text-ui-sm text-cadeira" accessibilityRole="alert">
            Não deu para remarcar: {remarcar.error.message}
          </Text>
        ) : null}
        {liberar.error ? (
          <Text className="mt-3 font-sans text-ui-sm text-cadeira" accessibilityRole="alert">
            {liberar.error.message}
          </Text>
        ) : null}

        {semFicha ? (
          <EstadoVazio
            className="mt-7"
            titulo="Você ainda não atende."
            descricao="Para ter agenda, crie a sua ficha na aba Equipe, em Adicionar profissional."
          />
        ) : carregando || carregandoFicha ? (
          <Carregando className="mt-7" />
        ) : erro ? (
          <EstadoErro className="mt-7" erro={erro} aoTentarDeNovo={recarregar} />
        ) : modo === 'mes' ? (
          <View className="mt-6">
            <CalendarioMes referencia={data} contagem={contagemDe(porDia)} aoEscolher={abrirDia} />
            <Text className="mt-4 font-sans text-ui-sm text-texto-3">
              Toque num dia para ver os horários dele.
            </Text>
          </View>
        ) : visao === 'grade' ? (
          <GradeAgenda
            dias={modo === 'dia' ? [data] : diasDaSemana}
            agendamentos={(modo === 'dia' ? agenda.data : doPeriodo.data) ?? []}
            bloqueios={bloqueios.data ?? []}
            faixas={grade.data ?? []}
            aoAbrir={abrir}
            aoRemarcar={confirmarRemarcacao}
            aoTocarVago={bloquearVazio}
            aoTocarBloqueio={liberar.liberar}
          />
        ) : modo === 'semana' ? (
          <VistaDaSemana
            dias={diasDaSemana}
            porDia={porDia}
            bloqueios={bloqueios.data ?? []}
            detalhada={visao === 'detalhada'}
            aoAbrirDia={abrirDia}
            aoAbrir={abrir}
            aoBloquear={bloquearAtendimento}
            aoLiberar={liberar.liberar}
          />
        ) : totalAtendimentos === 0 && bloqueiosHoje.length === 0 ? (
          <EstadoVazio
            className="mt-7"
            titulo={faixaDoDia ? 'Agenda livre.' : 'Dia de folga.'}
            descricao={
              faixaDoDia
                ? 'Ninguém marcou neste dia ainda.'
                : 'Este dia está fora da sua grade semanal.'
            }
          />
        ) : visao === 'resumida' ? (
          <View className="mt-6 border-t border-borda">
            {blocos
              .filter(
                (b) => b.tipo === 'atendimento' || b.tipo === 'bloqueio' || b.tipo === 'agora'
              )
              .map((bloco) =>
                bloco.tipo === 'agora' ? (
                  <View key="agora" className="flex-row items-center gap-3 py-1">
                    <Text className="w-12 font-sans-semibold text-ui-sm text-cadeira">
                      {bloco.hora}
                    </Text>
                    <View className="h-px flex-1 bg-cadeira/60" />
                  </View>
                ) : bloco.tipo === 'bloqueio' ? (
                  <View
                    key={bloco.item.bloqueio.id ?? bloco.hora}
                    className="border-b border-borda py-2"
                  >
                    <LinhaBloqueio item={bloco.item} aoLiberar={liberar.liberar} compacto />
                  </View>
                ) : (
                  <LinhaResumida key={bloco.item.id} item={bloco.item} aoAbrir={abrir} />
                )
              )}
          </View>
        ) : (
          <View className="mt-8 gap-3">
            {blocos.map((bloco) =>
              bloco.tipo === 'agora' ? (
                <View
                  key="agora"
                  className="flex-row items-center gap-3"
                  accessibilityLabel={`Agora, ${bloco.hora}`}
                >
                  <Text className="w-14 font-sans-semibold text-ui-sm text-cadeira">
                    {bloco.hora}
                  </Text>
                  <View className="h-2 w-2 rounded-full bg-cadeira" />
                  <View className="h-px flex-1 bg-cadeira/60" />
                </View>
              ) : bloco.tipo === 'bloqueio' ? (
                <LinhaBloqueio
                  key={bloco.item.bloqueio.id ?? bloco.hora}
                  item={bloco.item}
                  aoLiberar={liberar.liberar}
                />
              ) : bloco.tipo === 'atendimento' ? (
                <View key={bloco.item.id} className="flex-row gap-3">
                  <Text className="w-14 pt-4 font-sans-semibold text-ui text-texto">
                    {bloco.hora}
                  </Text>
                  <CartaoAtendimento
                    item={bloco.item}
                    hora={bloco.hora}
                    aoAbrir={abrir}
                    aoBloquear={bloquearAtendimento}
                  />
                </View>
              ) : (
                <View key={bloco.chave} className="flex-row gap-3">
                  <Text className="w-14 pt-[10px] font-sans text-ui-sm text-texto-3">
                    {bloco.hora}
                  </Text>
                  {/* tracejado sem raio: no Android, dashed + border-radius nao renderiza */}
                  <View className="flex-1 items-center border border-dashed border-borda p-[10px]">
                    <Text className="font-sans text-ui-sm text-texto-3">Livre</Text>
                  </View>
                </View>
              )
            )}
          </View>
        )}

        {modo === 'dia' && cancelados.length > 0 ? (
          <Text className="mt-6 font-sans text-ui-sm text-texto-3">
            {cancelados.length === 1
              ? '1 horário cancelado neste dia.'
              : `${cancelados.length} horários cancelados neste dia.`}
          </Text>
        ) : null}
      </View>

      <Modal
        visible={escolhendo}
        transparent
        animationType="fade"
        onRequestClose={() => setEscolhendo(false)}
      >
        <View className="flex-1 items-center justify-center bg-black/70 px-4">
          {/* tocar fora fecha, como em qualquer seletor de data */}
          <Pressable
            accessibilityLabel="Fechar o calendário"
            onPress={() => setEscolhendo(false)}
            className="absolute inset-0"
          />
          <View
            accessibilityViewIsModal
            className="w-full max-w-[420px] rounded-[6px] border border-borda bg-superficie px-5 pb-4 pt-5"
          >
            <ScrollView>
              <Text accessibilityRole="header" className="font-display text-d-23 text-texto">
                Escolher data
              </Text>
              <View className="mt-4 flex-row items-center justify-between">
                <Seta
                  direcao={-1}
                  aoTocar={() => setMesDoSeletor(andarPeriodo('mes', mesDoSeletor, -1))}
                  rotulo="Mês anterior no calendário"
                />
                <Text className="font-sans-semibold text-ui-lg text-texto">
                  {mesSeletor.rotulo}
                </Text>
                <Seta
                  direcao={1}
                  aoTocar={() => setMesDoSeletor(andarPeriodo('mes', mesDoSeletor, 1))}
                  rotulo="Próximo mês no calendário"
                />
              </View>
              <View className="mt-3">
                <CalendarioMes
                  referencia={mesDoSeletor}
                  contagem={contagemSeletor}
                  selecionado={data}
                  aoEscolher={abrirDia}
                  compacto
                />
              </View>
              <View className="mt-3 flex-row justify-between">
                <BotaoAtelie
                  variante="texto"
                  titulo="Hoje"
                  onPress={() => abrirDia(hojeCalendarDate())}
                />
                <BotaoAtelie
                  variante="texto"
                  titulo="Fechar"
                  onPress={() => setEscolhendo(false)}
                />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <ModalBloqueio
        profissionalId={profissional?.id}
        pedido={pedidoBloqueio}
        aoFechar={() => setPedidoBloqueio(null)}
        aoMarcarHorario={
          doVazio
            ? () => {
                setPedidoBloqueio(null);
                router.push('/novo-agendamento/cliente' as never);
              }
            : undefined
        }
      />
    </TelaRolavel>
  );
}

function diaCurto(dia: CalendarDate | null): string {
  const d = dia ? parseCalendarDate(dia) : null;
  if (!d) return '';
  return `${nomeDiaSemana(d.getDay() as DiaSemana).toLowerCase()}, ${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** O cartao do atendimento na visao detalhada (dia e semana), com a baixa e o bloqueio. */
function CartaoAtendimento({
  item,
  hora,
  aoAbrir,
  aoBloquear,
}: {
  item: Agendamento;
  hora: string;
  aoAbrir: (item: Agendamento) => void;
  aoBloquear: (item: Agendamento) => void;
}) {
  return (
    <View className="flex-1">
      <Pressable
        onPress={() => aoAbrir(item)}
        accessibilityRole="button"
        accessibilityLabel={`${hora}, ${item.clienteNome ?? ''}, ${item.servicoNome ?? ''}`}
        className={cn(
          'flex-row items-center gap-3 rounded-[3px] border border-borda bg-superficie px-5 py-4',
          // so o que ainda vai acontecer leva o filete dourado; o resto fica sem
          // ele e com o selo do status. Sem esmaecer: opacidade derrubava o
          // contraste do texto abaixo do minimo de leitura (WCAG AA).
          item.status === 'AGENDADO' && 'border-l-2 border-l-latao'
        )}
        style={({ pressed }) => (pressed ? { opacity: 0.75 } : null)}
      >
        <View className="flex-1 gap-1">
          <Text className="font-display text-ds-20 text-texto" numberOfLines={1}>
            {item.clienteNome}
          </Text>
          <Text className="font-sans text-ui-sm text-texto-2" numberOfLines={1}>
            {item.servicoNome ?? ''}, {formatDuracao(item.duracaoMinutos)}
          </Text>
          {item.primeiraVisita && item.status === 'AGENDADO' ? <Selo>Primeira visita</Selo> : null}
          {item.status && item.status !== 'AGENDADO' ? (
            <Selo apagado>{ROTULO_STATUS[item.status]}</Selo>
          ) : null}
        </View>
        <Text className="font-sans text-ds-24 text-texto-3">›</Text>
      </Pressable>
      <Baixa item={item} />
      {item.status === 'AGENDADO' ? (
        <View className="flex-row justify-end">
          <BotaoAtelie
            variante="texto"
            titulo="Bloquear este horário"
            accessibilityLabel={`Bloquear o horário das ${formatHora(item.inicio)} (${item.clienteNome ?? ''} continua marcado)`}
            onPress={() => aoBloquear(item)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Uma linha por atendimento: hora, nome, servico e o status em texto curto. */
function LinhaResumida({
  item,
  aoAbrir,
}: {
  item: Agendamento;
  aoAbrir: (item: Agendamento) => void;
}) {
  const marcado = item.status === 'AGENDADO';
  return (
    <View className="flex-row items-center gap-3 border-b border-borda py-2">
      <Pressable
        onPress={() => aoAbrir(item)}
        accessibilityRole="button"
        accessibilityLabel={`${formatHora(item.inicio)}, ${item.clienteNome ?? ''}, ${item.servicoNome ?? ''}`}
        className="flex-1 flex-row items-center gap-3 py-1"
      >
        <Text
          className={cn('w-12 font-sans-semibold text-ui', marcado ? 'text-texto' : 'text-texto-3')}
        >
          {formatHora(item.inicio)}
        </Text>
        <View className={cn('h-2 w-2 rounded-full', marcado ? 'bg-latao' : 'bg-borda')} />
        <Text className="flex-1 font-sans-medium text-ui text-texto" numberOfLines={1}>
          {item.clienteNome}
          <Text className="font-sans text-texto-3">
            {'  '}
            {item.servicoNome ?? ''}
          </Text>
        </Text>
        <Text className="font-sans text-ui-sm text-texto-3" numberOfLines={1}>
          {marcado
            ? formatDuracao(item.duracaoMinutos)
            : item.status
              ? ROTULO_STATUS[item.status].toLowerCase()
              : ''}
        </Text>
      </Pressable>
      <Baixa item={item} compacto />
    </View>
  );
}

/**
 * A semana em lista: cada dia com os horarios dele e a baixa ali mesmo. Resumida, uma
 * linha por horario; detalhada, os mesmos cartoes do dia. Os bloqueios de cada dia vao
 * junto, na ordem do horario.
 */
function VistaDaSemana({
  dias,
  porDia,
  bloqueios,
  detalhada,
  aoAbrirDia,
  aoAbrir,
  aoBloquear,
  aoLiberar,
}: {
  dias: CalendarDate[];
  porDia: Map<CalendarDate, Agendamento[]>;
  bloqueios: Bloqueio[];
  detalhada: boolean;
  aoAbrirDia: (dia: CalendarDate) => void;
  aoAbrir: (item: Agendamento) => void;
  aoBloquear: (item: Agendamento) => void;
  aoLiberar: (b: BloqueioNoDia) => void;
}) {
  return (
    <View className="mt-6">
      {dias.map((dia) => {
        const lista = (porDia.get(dia) ?? [])
          .filter((a) => a.status !== 'CANCELADO')
          .sort((a, b) => Date.parse(a.inicio ?? '') - Date.parse(b.inicio ?? ''));
        const doDia = bloqueiosDoDia(bloqueios, dia);
        // atendimentos e bloqueios intercalados pelo horario
        const linhas: (
          { tipo: 'a'; a: Agendamento; min: number } | { tipo: 'b'; b: BloqueioNoDia; min: number }
        )[] = [
          ...lista.map((a) => ({ tipo: 'a' as const, a, min: minutosNoDia(a.inicio, dia) ?? 0 })),
          ...doDia.map((b) => ({ tipo: 'b' as const, b, min: b.diaInteiro ? -1 : b.inicio })),
        ].sort((x, y) => x.min - y.min);
        const d = parseCalendarDate(dia);
        const ehHoje = isHoje(dia);
        const inteiro = doDia.some((b) => b.diaInteiro);
        return (
          <View key={dia} className="border-b border-borda py-4">
            <Pressable
              onPress={() => aoAbrirDia(dia)}
              accessibilityRole="button"
              accessibilityLabel={`Abrir ${diaPorExtenso(dia)}`}
              className="flex-row items-baseline justify-between"
            >
              <Text className={cn('font-display text-ds-20', ehHoje ? 'text-latao' : 'text-texto')}>
                {d ? `${nomeDiaSemana(d.getDay() as DiaSemana)}, ${d.getDate()}` : dia}
                {ehHoje ? ' (hoje)' : ''}
              </Text>
              <Text className="font-sans text-ui-sm text-texto-3">
                {lista.length === 0
                  ? inteiro
                    ? 'bloqueado'
                    : 'livre'
                  : `${lista.length} ${lista.length === 1 ? 'horário' : 'horários'}`}
              </Text>
            </Pressable>
            <View className={detalhada ? 'mt-3 gap-3' : undefined}>
              {linhas.map((l) =>
                l.tipo === 'b' ? (
                  <View key={l.b.bloqueio.id ?? `${dia}-${l.min}`} className="mt-2">
                    <LinhaBloqueio item={l.b} aoLiberar={aoLiberar} compacto={!detalhada} />
                  </View>
                ) : detalhada ? (
                  <View key={l.a.id} className="flex-row gap-3">
                    <Text className="w-14 pt-4 font-sans-semibold text-ui text-texto">
                      {formatHora(l.a.inicio)}
                    </Text>
                    <CartaoAtendimento
                      item={l.a}
                      hora={formatHora(l.a.inicio)}
                      aoAbrir={aoAbrir}
                      aoBloquear={aoBloquear}
                    />
                  </View>
                ) : (
                  <View key={l.a.id} className="mt-2 flex-row items-center gap-3">
                    <Pressable
                      onPress={() => aoAbrir(l.a)}
                      accessibilityRole="button"
                      accessibilityLabel={`${formatHora(l.a.inicio)}, ${l.a.clienteNome ?? ''}, ${l.a.servicoNome ?? ''}`}
                      className="flex-1 flex-row items-center gap-3 py-1"
                    >
                      <Text className="w-12 font-sans-semibold text-ui text-texto">
                        {formatHora(l.a.inicio)}
                      </Text>
                      <View className="flex-1">
                        <Text className="font-sans-medium text-ui text-texto" numberOfLines={1}>
                          {l.a.clienteNome}
                        </Text>
                        <Text className="font-sans text-ui-sm text-texto-3" numberOfLines={1}>
                          {l.a.servicoNome}
                          {l.a.status !== 'AGENDADO' && l.a.status
                            ? `, ${ROTULO_STATUS[l.a.status].toLowerCase()}`
                            : ''}
                        </Text>
                      </View>
                    </Pressable>
                    <Baixa item={l.a} compacto />
                  </View>
                )
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Seta({
  direcao,
  aoTocar,
  rotulo,
}: {
  direcao: 1 | -1;
  aoTocar: () => void;
  rotulo: string;
}) {
  return (
    <Pressable
      onPress={aoTocar}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={rotulo}
      className="h-11 w-11 items-center justify-center rounded-full border border-borda"
      style={({ pressed }) => (pressed ? { opacity: 0.6 } : null)}
    >
      <Text className="font-sans text-ds-24 text-texto-2">{direcao === 1 ? '›' : '‹'}</Text>
    </Pressable>
  );
}

function Selo({ children, apagado }: { children: string; apagado?: boolean }) {
  return (
    <View
      className={cn(
        'mt-1 self-start rounded-full px-3 py-[3px]',
        // "Primeira visita" so com contorno: o fundo dourado deixava o texto dourado
        // abaixo do contraste minimo no tema claro
        apagado ? 'bg-borda/60' : 'border border-latao/50'
      )}
    >
      <Text className={cn('font-sans-medium text-ui-xs', apagado ? 'text-texto-2' : 'text-latao')}>
        {children}
      </Text>
    </View>
  );
}
