import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { DisciplineLevelUp } from '../../api/play';
import { apiErrorCode, trailApi, type EnergyState, type FichamentoResponse } from '../../api/trail';
import { GuidedSummary, ReadingPanel, useGuidedReading } from '../../components/trail/GuidedSummary';
import { ConfirmSheet, ResultBar, ResultText, TrailTopBar } from '../../components/trail/TrailUi';
import { PhaseEnd } from '../../components/trail/PhaseEnd';
import { GameButton } from '../../components/ui/GameButton';
import { EnergyPill } from '../../components/ui/EnergyPill';
import { useConfetti } from '../../hooks/useConfetti';
import { useGameSounds } from '../../hooks/useGameSounds';
import { useAppearance } from '../../hooks/useAppearance';
import { useUserStore } from '../../stores/userStore';
import { checkWriting, countWords } from '../../lib/writing-check';
import { colors, familyTokens } from '../../theme/colors';
import type { PlayStackParamList } from '../../navigation/AppTabs';

type Props = NativeStackScreenProps<PlayStackParamList, 'TrailFichamento'>;

/** Busca o fichamento e só mostra a tela com os dados na mão. */
export function TrailFichamentoScreen({ route, navigation }: Props) {
  const { theme } = useAppearance();
  const { data, error } = useQuery({
    queryKey: ['trail-fichamento', route.params.key],
    queryFn: async () => (await trailApi.fichamento(route.params.key)).data,
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (apiErrorCode(error) === 'no_energy') navigation.replace('NoEnergy');
  }, [error]);

  if (!data) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.background }]}>
        {error ? (
          <>
            <Text style={[styles.message, { color: theme.foreground }]}>Não foi possível abrir o fichamento.</Text>
            <GameButton variant="main" onPress={() => navigation.goBack()}>
              Voltar ao mapa
            </GameButton>
          </>
        ) : (
          <ActivityIndicator color={colors.family.brandEdge} size="large" />
        )}
      </SafeAreaView>
    );
  }

  return <Fichamento data={data} onExit={() => navigation.goBack()} />;
}

/** O verificador do site; se o aparelho não tiver o que ele usa, sobra a conta de palavras. */
function check(text: string, minWords: number, themeWords: string[]) {
  try {
    return checkWriting(text, themeWords);
  } catch {
    const ok = words(text) >= minWords;
    return { ok, message: ok ? '' : `Escreva pelo menos ${minWords} palavras.`, themeWords: [] as string[] };
  }
}

function words(text: string): number {
  try {
    return countWords(text);
  } catch {
    return (text.match(/[A-Za-zÀ-ÿ]+/g) ?? []).length;
  }
}

// A folha: 5 linhas de 40. A frase de começo ocupa a primeira e a pessoa continua nas outras
const LINE = 40;
const PAGE_LINES = 5;

/**
 * Fichamento, como o da web (BetaPlay/Fichamento.vue): o resumo curto de uma fase já concluída,
 * na leitura guiada, e 2 anotações que continuam a frase "Sobre o conteúdo, eu aprendi que". A
 * tela confere cada anotação na hora; o servidor confere de novo e grava tudo no fim, com o XP e
 * a energia (custa 3, rende 5). Sair no meio não grava nada nem gasta energia.
 */
function Fichamento({ data, onExit }: { data: FichamentoResponse; onExit: () => void }) {
  const { fichamento, notes } = data;
  const prompts = notes.prompts;
  const { isDark, theme } = useAppearance();
  const t = familyTokens(isDark);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const updateFromApi = useUserStore((s) => s.updateFromApi);
  const setEnergy = useUserStore((s) => s.setEnergy);
  const hasInfiniteLives = useUserStore((s) => s.hasInfiniteLives);
  const { ConfettiView, fire: fireConfetti } = useConfetti();
  const { playPhaseComplete } = useGameSounds();

  // A bateria desce 1 por passo para mostrar o custo; a cobrança de verdade é no fim
  const [energy, setShownEnergy] = useState<EnergyState>(data.energy);
  const stepCost = data.energy_cost / (1 + prompts.length);
  const spendStep = () => {
    if (!energy.infinite) setShownEnergy((e) => ({ ...e, value: Math.max(0, e.value - stepCost) }));
  };

  const [stage, setStage] = useState<'summary' | 'notes' | 'done'>('summary');
  const [confirmExit, setConfirmExit] = useState(false);

  /* ===== O resumo ===== */
  const [summaryRead, setSummaryRead] = useState(false);
  const [summaryConfirmed, setSummaryConfirmed] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const summaryY = useRef(0);
  const scrollY = useRef(0);
  const viewport = useRef(0);

  const reading = useGuidedReading(stage === 'summary' ? fichamento.summary_blocks : EMPTY, {
    onFinished: () => setSummaryRead(true),
    onFocus: (y, height) => {
      const top = summaryY.current + y;
      if (top < scrollY.current + 40 || top + height > scrollY.current + viewport.current - 200) {
        scrollRef.current?.scrollTo({ y: Math.max(0, top - 80), animated: true });
      }
    },
  });

  const confirmSummary = () => {
    setSummaryConfirmed(true);
    spendStep();
  };

  /* ===== As anotações ===== */
  const [noteIndex, setNoteIndex] = useState(0);
  const [written, setWritten] = useState<string[]>(() => prompts.map(() => ''));
  const [noteSaved, setNoteSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<TextInput>(null);
  // Onde a folha está na rolagem: quando o teclado abre, a tela rola até ela
  const sheetY = useRef(0);
  // No Android, com o app desenhado até a borda (edgeToEdgeEnabled), a janela não encolhe com o
  // teclado e o KeyboardAvoidingView não age: a tela ganha embaixo a altura do teclado, para a
  // folha e o "Anotar" ficarem acima dele e a rolagem alcançar tudo.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      if (Platform.OS === 'android') setKeyboardHeight(e.endCoordinates.height);
      // Espera a tela encolher antes de rolar
      setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, sheetY.current - 24), animated: true }), 80);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const note = written[noteIndex] ?? '';
  const count = words(note);
  const isLastNote = noteIndex === prompts.length - 1;
  const live = check(note, notes.min_words, fichamento.theme_words);

  const setNote = (text: string) => {
    const clean = text.replace(/\s*\n\s*/g, ' ').slice(0, notes.max_chars);
    setWritten((prev) => prev.map((value, i) => (i === noteIndex ? clean : value)));
    setError(null);
  };

  const saveNote = () => {
    const verdict = check(note, notes.min_words, fichamento.theme_words);
    if (!verdict.ok) {
      setError(verdict.message);
      return;
    }
    inputRef.current?.blur();
    setNoteSaved(true);
    spendStep();
  };

  const openNote = (index: number) => {
    setNoteIndex(index);
    setNoteSaved(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  /* ===== Fim ===== */
  const [saving, setSaving] = useState(false);
  const [xpGained, setXpGained] = useState(0);
  const [energyGained, setEnergyGained] = useState(0);
  const [levelUp, setLevelUp] = useState<DisciplineLevelUp | null>(null);

  const finish = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const { data: response } = await trailApi.finishFichamento(fichamento.key, written);
      setXpGained(response.xp_gained);
      setEnergyGained(response.energy_gained);
      setLevelUp(response.discipline_level_up);
      updateFromApi({ xp: response.user.xp });
      setEnergy(response.user.energy);
      setStage('done');
      fireConfetti();
      playPhaseComplete();
    } catch (e) {
      const response = (e as { response?: { status?: number; data?: { errors?: Record<string, string[]> } } }).response;
      if (response?.status === 409) {
        onExit();
        return;
      }
      // O servidor recusou uma anotação: volta para ela, com a mensagem
      const errors = response?.status === 422 ? response.data?.errors : undefined;
      const failed = errors ? Object.keys(errors).find((field) => field.startsWith('notes.')) : undefined;
      if (errors && failed) {
        openNote(Number(failed.split('.')[1]) || 0);
        setError(errors[failed][0]);
      } else {
        setError('Não deu para guardar o fichamento. Confira a conexão e tente de novo.');
      }
    } finally {
      setSaving(false);
    }
  };

  const nextNote = () => {
    if (isLastNote) finish();
    else openNote(noteIndex + 1);
  };

  const exit = () => {
    if (stage !== 'done' && (reading.coverage > 0 || summaryConfirmed)) setConfirmExit(true);
    else onExit();
  };

  // Ao sair, o mapa e as conquistas mostram o que mudou
  useEffect(
    () => () => {
      queryClient.invalidateQueries({ queryKey: ['trail-map'] });
      queryClient.invalidateQueries({ queryKey: ['disciplines'] });
    },
    [],
  );

  if (stage === 'done') {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
        <PhaseEnd
          title="Fichamento"
          mark="feito!"
          count={prompts.length}
          countLabel="Anotações"
          xp={xpGained}
          energy={energyGained > 0 ? energyGained : undefined}
          premium={hasInfiniteLives}
          levelUp={levelUp}
          onDone={onExit}
        />
        <ConfettiView />
      </SafeAreaView>
    );
  }

  const stepsDone = (summaryConfirmed ? 1 : 0) + noteIndex + (noteSaved ? 1 : 0);
  const caption = `${fichamento.legislation_title} · Etapa ${fichamento.section_number} · Quadrado ${fichamento.group_number}, fase ${fichamento.phase_number} · ${
    stage === 'summary' ? 'Resumo' : `Anotação ${noteIndex + 1} de ${prompts.length}`
  }`;
  const muted = isDark ? colors.gray[400] : colors.gray[500];
  const strong = isDark ? '#fff' : colors.gray[900];
  const rule = isDark ? colors.gray[700] : colors.gray[200];
  const margin = isDark ? '#7f1d1d' : '#fecaca';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top', 'left', 'right']}>
      <TrailTopBar progress={(stepsDone / (1 + prompts.length)) * 100} onExit={exit} right={<EnergyPill energy={energy} />} caption={caption} />

      <KeyboardAvoidingView style={[styles.flex, keyboardHeight > 0 && { paddingBottom: keyboardHeight }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.flex}>
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            onLayout={(e) => {
              viewport.current = e.nativeEvent.layout.height;
            }}
            onScroll={(e) => {
              scrollY.current = e.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={64}
          >
            <Text style={[styles.kicker, { color: t.brandSoftInk }]}>FICHAMENTO</Text>

            {stage === 'summary' ? (
              <>
                <Text style={[styles.title, { color: strong }]}>{fichamento.title}</Text>
                <View
                  style={styles.summary}
                  onLayout={(e) => {
                    summaryY.current = e.nativeEvent.layout.y;
                  }}
                >
                  <GuidedSummary reading={reading} />
                  <GameButton variant="main" size="lg" fullWidth disabled={!summaryRead || summaryConfirmed} onPress={confirmSummary} style={{ marginTop: 32 }}>
                    Concluir
                  </GameButton>
                  {!summaryRead ? (
                    <Text style={[styles.hint, { color: muted }]}>
                      {reading.coverage > 0
                        ? `Leitura em ${Math.round(reading.coverage * 100)}%. Rolar ou pular trechos não conta: a leitura guiada precisa passar pelo texto.`
                        : 'Toque em iniciar e acompanhe a leitura guiada até o fim para concluir.'}
                    </Text>
                  ) : null}
                </View>
              </>
            ) : (
              <>
                <Text style={[styles.title, { color: strong }]}>Agora, com as suas palavras</Text>
                <Text style={[styles.subtitle, { color: muted }]}>Continue a frase com pelo menos {notes.min_words} palavras.</Text>

                {/* A folha pautada: a frase começa na primeira linha e a pessoa continua */}
                <View
                  style={[styles.page, { height: PAGE_LINES * LINE }]}
                  onLayout={(e) => {
                    sheetY.current = e.nativeEvent.layout.y;
                  }}
                >
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <View style={[styles.margin, { backgroundColor: margin }]} />
                    {Array.from({ length: PAGE_LINES }, (_, n) => (
                      <View key={n} style={[styles.rule, { top: (n + 1) * LINE - 1, backgroundColor: rule }]} />
                    ))}
                  </View>
                  <Text style={[styles.prompt, { color: strong }]} numberOfLines={1}>
                    {prompts[noteIndex]}
                  </Text>
                  <TextInput
                    key={noteIndex}
                    ref={inputRef}
                    value={note}
                    onChangeText={setNote}
                    editable={!noteSaved}
                    multiline
                    maxLength={notes.max_chars}
                    placeholder="escreva aqui..."
                    placeholderTextColor={colors.gray[400]}
                    accessibilityLabel={prompts[noteIndex]}
                    autoFocus={noteIndex > 0}
                    style={[styles.input, { color: strong, height: (PAGE_LINES - 1) * LINE }]}
                    textAlignVertical="top"
                    selectionColor={colors.blue[500]}
                  />
                </View>
                <Text style={[styles.meter, { color: count >= notes.min_words ? colors.green[600] : muted }]}>
                  {count < notes.min_words ? `${count} de ${notes.min_words} palavras` : `${count} palavras. Pode anotar.`}
                </Text>

                {error && !noteSaved ? <Text style={styles.error}>{error}</Text> : null}
              </>
            )}
          </ScrollView>

          {stage === 'summary' && !summaryConfirmed ? <ReadingPanel reading={reading} /> : null}
        </View>

        {stage === 'summary' && summaryConfirmed ? <ResultBar correct title="Resumo lido!" onContinue={() => setStage('notes')} /> : null}

        {stage === 'notes' && !noteSaved ? (
          <View style={[styles.footer, { borderTopColor: isDark ? colors.gray[800] : colors.gray[100], paddingBottom: Math.max(insets.bottom, 8) + 12 }]}>
            <GameButton variant="main" size="lg" fullWidth disabled={note.trim().length === 0} onPress={saveNote}>
              Anotar
            </GameButton>
          </View>
        ) : null}

        {stage === 'notes' && noteSaved ? (
          <ResultBar
            key={noteIndex}
            correct
            title={isLastNote ? 'Fichamento feito!' : `Anotação ${noteIndex + 1} de ${prompts.length} guardada`}
            buttonLabel={isLastNote ? (saving ? 'Guardando...' : 'Concluir o fichamento') : 'Próxima anotação'}
            onContinue={nextNote}
          >
            {live.themeWords.length > 0 ? <ResultText correct>Você usou: {live.themeWords.join(', ')}.</ResultText> : null}
            {isLastNote && error ? (
              <ResultText correct bold>
                {error}
              </ResultText>
            ) : null}
          </ResultBar>
        ) : null}

      </KeyboardAvoidingView>

      <ConfirmSheet
        visible={confirmExit}
        title="Sair do fichamento?"
        text="O fichamento só é guardado no fim, com as duas anotações. Se sair agora, ele recomeça do resumo, e nenhuma energia é gasta."
        stayLabel="Continuar o fichamento"
        leaveLabel="Sair mesmo assim"
        onStay={() => setConfirmExit(false)}
        onLeave={() => {
          setConfirmExit(false);
          onExit();
        }}
      />
      <ConfettiView />
    </SafeAreaView>
  );
}

const EMPTY: never[] = [];

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  message: { fontSize: 15, textAlign: 'center' },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  kicker: { fontSize: 14, fontWeight: '800', letterSpacing: 0.5 },
  title: { marginTop: 4, fontSize: 24, lineHeight: 31, fontWeight: '800' },
  subtitle: { marginTop: 4, fontSize: 14 },
  summary: { marginTop: 20 },
  hint: { marginTop: 12, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  page: { marginTop: 24, width: '100%', maxWidth: 352, paddingLeft: 20 },
  margin: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 2 },
  rule: { position: 'absolute', left: 8, right: 0, height: 1 },
  prompt: { height: LINE, lineHeight: LINE, fontSize: 18, fontWeight: '800' },
  input: {
    fontSize: 18,
    lineHeight: LINE,
    padding: 0,
    paddingTop: Platform.OS === 'ios' ? 10 : 0,
    includeFontPadding: false,
  },
  meter: { marginTop: 8, fontSize: 14 },
  error: { marginTop: 12, fontSize: 14, fontWeight: '700', color: colors.red[600] },
  footer: { borderTopWidth: 2, paddingHorizontal: 16, paddingTop: 16 },
});
