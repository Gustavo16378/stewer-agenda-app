/**
 * Bloqueio de horario direto da agenda.
 *
 * Bloquear NAO cancela ninguem: quem ja marcou naquele horario continua marcado. O
 * bloqueio so impede marcacoes novas dali para frente (a API recusa com 409
 * HORARIO_BLOQUEADO e a lista de horarios livres some com ele). Serve para pausa fora do
 * intervalo de sempre, feriado, compromisso, folga.
 *
 * Abre de tres lugares: o botao "Bloquear horario" da agenda, o "Bloquear este horario"
 * de um atendimento (ja vem com o horario dele) e um toque num horario vazio da grade.
 */
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { useCriarBloqueio, useRemoverBloqueio } from '@/api/hooks';
import type { Bloqueio } from '@/api/types';
import { BotaoAtelie } from '@/components/atelie/base';
import { Campo } from '@/components/ui/campo';
import { Interruptor } from '@/components/ui/interruptor';
import { cn } from '@/lib/cn';
import { confirmar } from '@/lib/confirmar';
import {
  diaPorExtenso,
  faixaValida,
  formatDataBr,
  formatFaixaHoras,
  instanteDe,
  mascaraData,
  parseDataBr,
  parseWallTime,
  somaDias,
  type CalendarDate,
} from '@/lib/datetime';
import { horaDosMinutos, type BloqueioNoDia } from '@/lib/grade-agenda';
import { PAINEL_CENTRALIZADO } from '@/lib/responsivo';

/** Motivos de um toque so; o campo aceita qualquer outro. */
const MOTIVOS = ['Intervalo', 'Feriado', 'Compromisso', 'Folga'] as const;

export interface PedidoDeBloqueio {
  dia: CalendarDate;
  /** "HH:mm"; sem horario, abre como dia inteiro */
  das?: string;
  ate?: string;
  /** ex.: "O horário do Joao continua marcado." */
  aviso?: string;
}

/** "11:30 às 12:00 · Intervalo" / "Dia inteiro · Feriado" */
export function descricaoDoBloqueio(b: Pick<BloqueioNoDia, 'diaInteiro' | 'bloqueio'>): string {
  const motivo = b.bloqueio.motivo ? ` · ${b.bloqueio.motivo}` : '';
  if (b.diaInteiro) return `Dia inteiro${motivo}`;
  return `${formatFaixaHoras(b.bloqueio.inicio, b.bloqueio.fim)}${motivo}`;
}

export function ModalBloqueio({
  profissionalId,
  pedido,
  aoFechar,
  aoMarcarHorario,
}: {
  profissionalId: string | undefined;
  /** null fecha o modal */
  pedido: PedidoDeBloqueio | null;
  aoFechar: () => void;
  /** vindo de um horario vazio da grade: o mesmo lugar oferece marcar alguem */
  aoMarcarHorario?: () => void;
}) {
  const criar = useCriarBloqueio(profissionalId);
  const [data, setData] = useState('');
  const [diaInteiro, setDiaInteiro] = useState(false);
  const [das, setDas] = useState('');
  const [ate, setAte] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!pedido) return;
    setData(formatDataBr(pedido.dia));
    setDiaInteiro(!pedido.das);
    setDas(pedido.das ?? '');
    setAte(pedido.ate ?? '');
    setMotivo('');
    setErro(null);
    criar.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido]);

  function salvar() {
    const dia = parseDataBr(data);
    if (!dia) return setErro('Data inválida. Use DD/MM/AAAA.');
    let inicio: string | null;
    let fim: string | null;
    if (diaInteiro) {
      inicio = instanteDe(dia, '00:00');
      fim = instanteDe(dia, '23:59');
    } else {
      const hi = parseWallTime(das);
      const hf = ate === '24:00' ? '24:00' : parseWallTime(ate);
      if (!hi || !hf) return setErro('Horários no formato HH:mm, por exemplo 11:30.');
      if (hf !== '24:00' && !faixaValida(hi, hf))
        return setErro('O fim precisa vir depois do início.');
      inicio = instanteDe(dia, hi);
      const amanha = somaDias(dia, 1);
      fim = hf === '24:00' ? (amanha ? instanteDe(amanha, '00:00') : null) : instanteDe(dia, hf);
    }
    if (!inicio || !fim) return setErro('Não foi possível montar o bloqueio.');
    setErro(null);
    const m = motivo.trim().slice(0, 240);
    criar.mutate({ inicio, fim, ...(m ? { motivo: m } : {}) }, { onSuccess: aoFechar });
  }

  const diaValido = parseDataBr(data);

  return (
    <Modal visible={!!pedido} transparent animationType="fade" onRequestClose={aoFechar}>
      <View className="flex-1 items-center justify-center bg-black/70 px-4">
        <Pressable accessibilityLabel="Fechar" onPress={aoFechar} className="absolute inset-0" />
        <View
          accessibilityViewIsModal
          className="max-h-[92%] w-full rounded-[6px] border border-borda bg-superficie"
          style={PAINEL_CENTRALIZADO}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="px-6 pb-6 pt-6"
          >
            <Text accessibilityRole="header" className="font-display text-ds-24 text-texto">
              Bloquear horário
            </Text>
            <Text className="mt-2 font-sans text-ui-sm text-texto-2">
              {pedido?.aviso
                ? 'Ninguém consegue marcar nesse horário.'
                : 'Ninguém consegue marcar nesse horário. Quem já estava marcado continua marcado.'}
            </Text>
            {pedido?.aviso ? (
              <View className="mt-4 rounded-[3px] border border-latao/40 px-4 py-3">
                <Text className="font-sans text-ui-sm text-texto">{pedido.aviso}</Text>
              </View>
            ) : null}

            <Campo
              className="mt-6"
              rotulo="Data"
              value={data}
              onChangeText={(t) => setData(mascaraData(t))}
              placeholder="DD/MM/AAAA"
              keyboardType="number-pad"
              maxLength={10}
              ajuda={diaValido ? diaPorExtenso(diaValido) : undefined}
            />

            <View className="mt-5 flex-row items-center justify-between border-b border-borda pb-4">
              <View className="flex-1 pr-4">
                <Text className="font-sans-medium text-ui text-texto">Dia inteiro</Text>
                <Text className="font-sans text-ui-sm text-texto-3">Feriado, folga, viagem</Text>
              </View>
              <Interruptor rotulo="Dia inteiro" ligado={diaInteiro} aoMudar={setDiaInteiro} />
            </View>

            {!diaInteiro ? (
              <View className="mt-5 flex-row gap-3">
                <Campo
                  className="flex-1"
                  rotulo="Das"
                  value={das}
                  onChangeText={setDas}
                  placeholder="11:30"
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                />
                <Campo
                  className="flex-1"
                  rotulo="Até"
                  value={ate}
                  onChangeText={setAte}
                  placeholder="12:00"
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                />
              </View>
            ) : null}

            <Text className="mt-6 font-sans-medium text-ui-sm text-texto-2">Motivo</Text>
            <View className="mt-2 flex-row flex-wrap gap-2">
              {MOTIVOS.map((m) => {
                const on = motivo === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => setMotivo(on ? '' : m)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    className={cn(
                      'rounded-full border px-4 py-2',
                      on ? 'border-latao bg-latao' : 'border-borda'
                    )}
                  >
                    <Text
                      className={cn(
                        'font-sans-medium text-ui-sm',
                        on ? 'text-fundo' : 'text-texto-2'
                      )}
                    >
                      {m}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Campo
              className="mt-3"
              rotulo="Ou escreva"
              value={(MOTIVOS as readonly string[]).includes(motivo) ? '' : motivo}
              onChangeText={setMotivo}
              placeholder="Curso de visagismo (opcional)"
              maxLength={240}
              erro={criar.error?.violacaoDe('motivo')}
            />

            {erro ? <Text className="mt-4 font-sans text-ui-sm text-cadeira">{erro}</Text> : null}
            {criar.error && !criar.error.temViolacoes ? (
              <Text className="mt-4 font-sans text-ui-sm text-cadeira">{criar.error.message}</Text>
            ) : null}

            <BotaoAtelie
              className="mt-7"
              titulo={diaInteiro ? 'Bloquear o dia' : 'Bloquear horário'}
              carregando={criar.isPending}
              onPress={salvar}
            />
            {aoMarcarHorario ? (
              <BotaoAtelie
                className="mt-3"
                variante="contorno"
                titulo="Marcar um cliente em vez disso"
                onPress={aoMarcarHorario}
              />
            ) : null}
            <BotaoAtelie className="mt-2" variante="texto" titulo="Voltar" onPress={aoFechar} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** "Liberar": tira o bloqueio (o horario volta a aparecer para marcar). */
export function useLiberarBloqueio(profissionalId: string | undefined) {
  const remover = useRemoverBloqueio(profissionalId);
  return {
    ...remover,
    liberar(b: Pick<BloqueioNoDia, 'diaInteiro' | 'bloqueio'>) {
      const id = b.bloqueio.id;
      if (!id) return;
      confirmar(
        b.diaInteiro ? 'Liberar o dia?' : 'Liberar este horário?',
        `${descricaoDoBloqueio(b)}. Ele volta a aparecer para os clientes marcarem.`,
        { textoConfirmar: 'Liberar', aoConfirmar: () => remover.mutate(id) }
      );
    },
  };
}

/** Uma linha de bloqueio nas listas (detalhada e resumida). */
export function LinhaBloqueio({
  item,
  aoLiberar,
  compacto = false,
}: {
  item: BloqueioNoDia;
  aoLiberar: (b: BloqueioNoDia) => void;
  compacto?: boolean;
}) {
  const hora = item.diaInteiro ? 'Dia' : horaDosMinutos(item.inicio);
  return (
    <View className={cn('flex-row items-center gap-3', compacto ? 'py-1' : '')}>
      <Text
        className={cn(
          'font-sans-semibold text-texto-3',
          compacto ? 'w-12 text-ui' : 'w-14 pt-[2px] text-ui'
        )}
      >
        {hora}
      </Text>
      <View
        className={cn(
          'flex-1 flex-row items-center gap-3 border border-dashed border-cadeira/50',
          compacto ? 'px-3 py-2' : 'px-4 py-3'
        )}
        accessibilityLabel={`Bloqueado: ${descricaoDoBloqueio(item)}`}
      >
        <View className="flex-1">
          <Text className="font-sans-medium text-ui-sm text-texto" numberOfLines={1}>
            Bloqueado
          </Text>
          <Text className="font-sans text-ui-sm text-texto-3" numberOfLines={1}>
            {descricaoDoBloqueio(item)}
          </Text>
        </View>
        <BotaoAtelie variante="texto" titulo="Liberar" onPress={() => aoLiberar(item)} />
      </View>
    </View>
  );
}

export type { Bloqueio };
