import { apiClient } from './client';
import type { ActiveSegment, CompletedSegment, DisciplineLevelUp, SegmentAnswer } from './play';

// Mapa novo (quadrados de 4 fases), rotas /trail da API. Os dados são os mesmos que a web
// recebe em /beta/play; os tipos seguem resources/js/types/beta-play.ts e
// resources/js/types/study-material.ts do site.

/* ===== Energia ===== */

/** Energia do mapa novo (EnergyService::payload no servidor). */
export type EnergyState = {
  value: number;
  max: number;
  // Hora do próximo +1 (nula com a barra cheia ou infinita)
  next_at: string | null;
  infinite: boolean;
};

/**
 * Combo: a sequência de acertos fechou um múltiplo. Devolve energia (`gained`) a quem não
 * assina; quem assina ganha XP (`xp`): na fase ele entra no fim, junto com o XP da fase; no
 * desafio, na hora. `xp` falta em servidores anteriores a isso.
 */
export type EnergyCombo = { streak: number; gained: number; xp?: number };

/** O que o combo rendeu, para o texto da barra de resultado (" +5 XP", " +1 de energia" ou nada). */
export function comboReward(combo: EnergyCombo): string {
  if ((combo.xp ?? 0) > 0) return ` +${combo.xp} XP`;
  return combo.gained > 0 ? ` +${combo.gained} de energia` : '';
}

/** Resposta de cada bloco verificado na fase (e de cada questão nova do desafio). */
export type EnergySpend = { energy: EnergyState; combo: EnergyCombo | null; out_of_energy: boolean };

/** O próximo anúncio da tela sem energia: o nosso (o vídeo do Premium) ou o do Google. */
export type RewardAd = { kind: 'house' | 'google'; video_url: string | null; seconds: number };

/**
 * Tela sem energia: a energia (com a hora do próximo +1), quanto o anúncio dá, quantos ainda
 * valem hoje (3 por dia) e qual vem agora. Servidores antigos não mandam `ads_left` nem `ad`.
 */
export type EnergyStatusResponse = {
  energy: EnergyState;
  ad_reward: number;
  ads_left?: number;
  ad?: RewardAd;
};

/** Anúncio assistido até o fim; depois do limite do dia, 429 com o código `ad_limit`. */
export type RewardAdResponse = { success: boolean; gained: number; energy: EnergyState; ads_left: number; ad: RewardAd };

/** Mínimo para abrir uma fase nova (config/energy.php no servidor). */
export const PHASE_OPEN_ENERGY = 12;

/* ===== Mapa ===== */

export type TrailGroupPhase = { id: number; is_complete: boolean; is_current: boolean };

// Desafio do quadrado: o último passo do quadrado que tem material de estudo
export type TrailChallengeState = {
  // Uuid do último bloco do quadrado
  key: string | null;
  // none: quadrado sem material · locked: faltam fases · available · complete
  state: 'none' | 'locked' | 'available' | 'complete';
  // É o passo atual da trilha: o quadrado seguinte espera por ele
  is_current: boolean;
  total: number;
  completed: number;
  questions: number;
};

// Dia da prova: fase paralela ao fim de cada etapa
export type TrailExamState = {
  // Uuid do último bloco da etapa
  key: string | null;
  // locked: falta concluir a etapa · empty: sem questões · available · complete: já entregou uma prova
  state: 'locked' | 'empty' | 'available' | 'complete';
  questions: number;
  seconds: number;
  xp_per_correct: number;
  // Refazer (da segunda vez em diante) custa energia ao começar
  retake_energy: number;
  best_correct: number;
  in_progress: boolean;
};

export type TrailGroup = {
  id: number;
  state: 'complete' | 'current' | 'locked';
  completed_phases: number;
  total_phases: number;
  completed_steps: number;
  total_steps: number;
  current_phase_id: number | null;
  phases: TrailGroupPhase[];
  challenge: TrailChallengeState;
};

/**
 * A bolinha do fichamento da etapa: cada fase concluída que tem fichamento publicado o libera.
 * locked: nenhum liberado · open: há o que fazer · caught_up: fez os liberados · complete: fez todos.
 */
export type TrailSectionFichamento = {
  state: 'locked' | 'open' | 'caught_up' | 'complete';
  total: number;
  released: number;
  done: number;
  // O próximo a fazer (o mais antigo liberado, na ordem da trilha)
  next: { key: string; group_number: number; phase_number: number } | null;
};

export type TrailSection = {
  number: number;
  legislation_title: string;
  completed_phases: number;
  total_phases: number;
  completed_steps: number;
  total_steps: number;
  is_current: boolean;
  groups: TrailGroup[];
  exam: TrailExamState;
  // Nula quando a etapa não tem fichamento publicado; falta em servidores anteriores a ele
  fichamento?: TrailSectionFichamento | null;
};

export type TrailMapResponse = {
  sections: TrailSection[];
  hasMoreAbove: boolean;
  hasMoreBelow: boolean;
  window: { before: number; after: number };
};

/* ===== Fase ===== */

export type TrailPhaseResponse = {
  legislation: { uuid: string; title: string };
  phaseId: number;
  // Passo dentro do quadrado e quantos passos ele tem (o desafio, quando há, é o último)
  phaseNumber: number;
  phasesPerGroup: number;
  isReview: boolean;
  // Os desafios que a fase apresenta: os blocos não concluídos (na revisão, todos)
  challenges: ActiveSegment[];
  // Texto da fase inteira e o que vem antes dela, com as respostas já gravadas
  phaseBlocks: CompletedSegment[];
  earlierBlocks: CompletedSegment[];
  hasMoreAbove: boolean;
  energy: EnergyState;
};

export type TrailChallengeResult = {
  segment_uuid: string;
  answers: SegmentAnswer[];
  correct_count: number;
  total_count: number;
};

export type TrailFinishResponse = {
  xp_gained: number;
  // A parte do xp_gained que veio do combo de quem assina (servidores antigos não mandam)
  combo_xp?: number;
  discipline_level_up: DisciplineLevelUp | null;
  user: { lives: number; xp: number; has_infinite_lives: boolean; energy: EnergyState };
};

/* ===== Desafio do quadrado (material de estudo) ===== */

export type StudyBoard = 'cebraspe' | 'fgv' | 'fcc' | 'vunesp';

const BOARD_LABELS: Record<string, string> = { cebraspe: 'Cebraspe', fgv: 'FGV', fcc: 'FCC', vunesp: 'Vunesp' };
export const boardLabel = (board: string) => BOARD_LABELS[board] ?? board;

/** Questão como o jogador recebe: sem gabarito, comentário nem fundamento. */
export type StudyQuestion = {
  board: StudyBoard;
  type: 'true_false' | 'multiple_choice';
  statement: string;
  options: Record<string, string> | null;
};

export type CheckpointQuestion = StudyQuestion & { position: number };

/** Trecho de texto do resumo com o estilo dele. */
export type SummaryInline = { text: string; bold?: true; italic?: true; code?: true };

/** O resumo em blocos (StudyMaterialService::summaryBlocks no servidor). */
export type SummaryBlock =
  | { type: 'heading'; level: number; inlines: SummaryInline[] }
  | { type: 'paragraph'; inlines: SummaryInline[] }
  | { type: 'list'; ordered: boolean; start: number; items: SummaryBlock[][] }
  | { type: 'quote'; blocks: SummaryBlock[] }
  | { type: 'table'; head: SummaryInline[][]; rows: SummaryInline[][][] }
  | { type: 'rule' }
  | { type: 'code'; text: string };

export type CheckpointMaterial = {
  uuid: string;
  title: string;
  legislation_title: string;
  summary_blocks: SummaryBlock[];
  questions: CheckpointQuestion[];
  done: boolean;
  summary_read: boolean;
  answered: number[];
};

export type CheckpointResponse = {
  checkpoint: { key: string; section_number: number; step_number: number; total: number; completed: number };
  materials: CheckpointMaterial[];
  energy: EnergyState;
};

export type CheckpointStepResponse = {
  material_completed: boolean;
  xp_gained: number;
  discipline_level_up: DisciplineLevelUp | null;
  checkpoint: { completed: number; total: number };
  user: { xp: number };
};

export type CheckpointAnswerResponse = CheckpointStepResponse & EnergySpend & {
  is_correct: boolean;
  correct_answer: string;
  explanation: string;
  legal_basis: string;
};

/* ===== Fichamento ===== */

/** O fichamento aberto: o resumo curto de uma fase já concluída e as 2 anotações. */
export type FichamentoResponse = {
  fichamento: {
    key: string;
    title: string;
    legislation_title: string;
    section_number: number;
    group_number: number;
    phase_number: number;
    summary_blocks: SummaryBlock[];
    // Palavras do resumo que, usadas na anotação, aparecem como "Você usou"
    theme_words: string[];
  };
  // As frases que cada anotação continua, o mínimo de palavras e o máximo de letras
  notes: { prompts: string[]; min_words: number; max_chars: number };
  xp: { reading: number; note: number };
  energy: EnergyState;
  // 1 por passo, cobrado no fim junto com o prêmio (que pode ter acabado hoje: 0)
  energy_cost: number;
  energy_reward: number;
};

export type FichamentoFinishResponse = {
  xp_gained: number;
  energy_gained: number;
  discipline_level_up: DisciplineLevelUp | null;
  user: { xp: number; energy: EnergyState };
};

/* ===== Dia da prova ===== */

export type ExamQuestion = StudyQuestion & { uuid: string };

export type ExamGiven = { answer: string; is_correct: boolean; correct_answer: string };

export type ExamAttempt = {
  seconds_left: number;
  seconds_total: number;
  xp: number;
  // Energia somada na prova até aqui (só é creditada na entrega)
  energy: number;
  questions: ExamQuestion[];
  answers: Record<string, ExamGiven>;
};

export type ExamReviewItem = ExamQuestion & ExamGiven & { explanation: string; legal_basis: string };

export type ExamResult = {
  correct: number;
  answered: number;
  total: number;
  xp_gained: number;
  energy_gained: number;
  best_correct: number;
  discipline_level_up: DisciplineLevelUp | null;
  user: { xp: number; energy: EnergyState };
  review: ExamReviewItem[];
};

export type ExamResponse = {
  exam: {
    key: string;
    section_number: number;
    legislation_title: string;
    questions: number;
    seconds: number;
    xp_per_correct: number;
    retake_energy: number;
    best_correct: number;
    attempts: number;
  };
  // Prova em andamento ao abrir (a pessoa saiu e voltou com o tempo correndo)
  attempt: ExamAttempt | null;
};

export type ExamAnswerResponse = {
  is_correct: boolean;
  correct_answer: string;
  // XP e energia somados na prova até aqui (só são creditados na entrega)
  xp: number;
  energy: number;
  finished: boolean;
  result: ExamResult | null;
};

/** Erro da API com o código que ela manda (`no_energy`, `unavailable`, `trail_disabled`). */
export function apiErrorCode(error: unknown): string | null {
  const data = (error as { response?: { data?: { code?: string } } })?.response?.data;
  return data?.code ?? null;
}

export const trailApi = {
  map: (before = 0, after = 0) => apiClient.get<TrailMapResponse>('/trail', { params: { before, after } }),

  phase: (phaseId: number) => apiClient.get<TrailPhaseResponse>(`/trail/phases/${phaseId}`),
  // Cada bloco verificado, certo ou errado: gasta a energia na hora
  attempt: (phaseId: number, correct: boolean) => apiClient.post<EnergySpend>('/trail/attempt', { phase_id: phaseId, correct }),
  finish: (phaseId: number, results: TrailChallengeResult[]) =>
    apiClient.post<TrailFinishResponse>('/trail/finish', { phase_id: phaseId, results }),

  challenge: (key: string) => apiClient.get<CheckpointResponse>(`/trail/challenges/${key}`),
  summary: (key: string, material: string) =>
    apiClient.post<CheckpointStepResponse>(`/trail/challenges/${key}/summary`, { material }),
  answer: (key: string, material: string, position: number, answer: string) =>
    apiClient.post<CheckpointAnswerResponse>(`/trail/challenges/${key}/answer`, { material, position, answer }),

  fichamento: (key: string) => apiClient.get<FichamentoResponse>(`/trail/fichamentos/${key}`),
  // Grava as 2 anotações de uma vez; anotação recusada volta 422 com `errors['notes.N']`
  finishFichamento: (key: string, notes: string[]) =>
    apiClient.post<FichamentoFinishResponse>(`/trail/fichamentos/${key}`, { notes }),

  exam: (key: string) => apiClient.get<ExamResponse>(`/trail/exams/${key}`),
  startExam: (key: string) => apiClient.post<ExamAttempt>(`/trail/exams/${key}/start`),
  answerExam: (key: string, question: string, answer: string) =>
    apiClient.post<ExamAnswerResponse>(`/trail/exams/${key}/answer`, { question, answer }),
  finishExam: (key: string) => apiClient.post<ExamResult>(`/trail/exams/${key}/finish`),

  energy: () => apiClient.get<EnergyStatusResponse>('/trail/energy'),
  rewardEnergy: () => apiClient.post<RewardAdResponse>('/trail/energy/reward'),
};
