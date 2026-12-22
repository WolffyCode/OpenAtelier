/** What the interface calls the switches it knows, whichever agent has them. */
export const SWITCHES_NS = 'oaAgentSwitches'

const zh = {
  planning: '先做计划',
  'planning.detail': '让它先看、先写计划，不改东西，你同意后才动手；它真要改时，问不问你看你选的那一档',
  fast: '快速模式',
  'fast.detail': '回复更快，用量更多',
  ultracode: 'Ultracode',
  'ultracode.detail': '遇到大任务，先自己排好工作流程再做',
  tier: '处理速度',
  'tier.detail': '快速：回得更快，用量更多；经济：回得慢一些，用量更少',
  'tier.default': '标准',
  'tier.flex': '经济',
  'tier.priority': '快速',
} satisfies Record<string, string>

/** Keys of {@link SWITCHES_NS}. */
export type SwitchesKey = keyof typeof zh

const en: Record<SwitchesKey, string> = {
  planning: 'Plan first',
  'planning.detail': 'Has it look and write a plan first, changing nothing until you agree. Should it try to change something all the same, the mode you chose decides whether you are asked',
  fast: 'Fast mode',
  'fast.detail': 'Answers sooner and uses more',
  ultracode: 'Ultracode',
  'ultracode.detail': 'For a large task it first works out a workflow of its own',
  tier: 'Processing speed',
  'tier.detail': 'Fast answers sooner and uses more. Economy answers later and uses less',
  'tier.default': 'Standard',
  'tier.flex': 'Economy',
  'tier.priority': 'Fast',
}

const ja: Record<SwitchesKey, string> = {
  planning: '先に計画する',
  'planning.detail': 'まず調べて計画を書かせ、同意するまで何も変えないよう指示します。それでも変更しようとしたとき、確認するかどうかは選んだモードによります',
  fast: '高速モード',
  'fast.detail': '応答が速くなり、使用量が増えます',
  ultracode: 'Ultracode',
  'ultracode.detail': '大きなタスクでは、まず自分で作業の流れを組み立てます',
  tier: '処理速度',
  'tier.detail': '高速：応答が速く、使用量が増えます。節約：応答は遅めで、使用量が減ります',
  'tier.default': '標準',
  'tier.flex': '節約',
  'tier.priority': '高速',
}

const es: Record<SwitchesKey, string> = {
  planning: 'Planificar primero',
  'planning.detail': 'Le pide que primero mire y escriba un plan, sin cambiar nada hasta que estés de acuerdo. Si aun así intenta cambiar algo, el modo elegido decide si se te pregunta',
  fast: 'Modo rápido',
  'fast.detail': 'Responde antes y consume más',
  ultracode: 'Ultracode',
  'ultracode.detail': 'En una tarea grande, primero organiza su propio flujo de trabajo',
  tier: 'Velocidad',
  'tier.detail': 'Rápida: responde antes y consume más. Económica: responde más tarde y consume menos',
  'tier.default': 'Normal',
  'tier.flex': 'Económica',
  'tier.priority': 'Rápida',
}

const fr: Record<SwitchesKey, string> = {
  planning: 'Planifier d’abord',
  'planning.detail': 'Lui demande de regarder et d’écrire d’abord un plan, sans rien modifier avant votre accord. S’il tente quand même une modification, le mode choisi décide si on vous demande',
  fast: 'Mode rapide',
  'fast.detail': 'Répond plus vite et consomme plus',
  ultracode: 'Ultracode',
  'ultracode.detail': 'Pour une tâche importante, il organise d’abord son propre déroulement',
  tier: 'Vitesse de traitement',
  'tier.detail': 'Rapide : répond plus vite et consomme plus. Économique : répond plus tard et consomme moins',
  'tier.default': 'Normale',
  'tier.flex': 'Économique',
  'tier.priority': 'Rapide',
}

const de: Record<SwitchesKey, string> = {
  planning: 'Erst planen',
  'planning.detail': 'Lässt ihn erst nachsehen und einen Plan schreiben, ohne etwas zu ändern, bis du zustimmst. Versucht er es trotzdem, entscheidet der gewählte Modus, ob du gefragt wirst',
  fast: 'Schneller Modus',
  'fast.detail': 'Antwortet schneller und verbraucht mehr',
  ultracode: 'Ultracode',
  'ultracode.detail': 'Bei einer großen Aufgabe plant er zuerst selbst den Ablauf',
  tier: 'Geschwindigkeit',
  'tier.detail': 'Schnell: antwortet früher und verbraucht mehr. Sparsam: antwortet später und verbraucht weniger',
  'tier.default': 'Normal',
  'tier.flex': 'Sparsam',
  'tier.priority': 'Schnell',
}

const ru: Record<SwitchesKey, string> = {
  planning: 'Сначала план',
  'planning.detail': 'Просит сначала посмотреть и написать план, ничего не меняя до вашего согласия. Если он всё же попытается что-то изменить, спросят ли вас, решает выбранный режим',
  fast: 'Быстрый режим',
  'fast.detail': 'Отвечает быстрее и расходует больше',
  ultracode: 'Ultracode',
  'ultracode.detail': 'Для большой задачи сначала сам составляет порядок работы',
  tier: 'Скорость обработки',
  'tier.detail': 'Быстро: отвечает раньше и расходует больше. Экономно: отвечает позже и расходует меньше',
  'tier.default': 'Обычная',
  'tier.flex': 'Экономно',
  'tier.priority': 'Быстро',
}

const pt: Record<SwitchesKey, string> = {
  planning: 'Planejar primeiro',
  'planning.detail': 'Pede que primeiro olhe e escreva um plano, sem mudar nada até você concordar. Se mesmo assim ele tentar mudar algo, o modo escolhido decide se você é consultado',
  fast: 'Modo rápido',
  'fast.detail': 'Responde mais cedo e consome mais',
  ultracode: 'Ultracode',
  'ultracode.detail': 'Numa tarefa grande, primeiro organiza o próprio fluxo de trabalho',
  tier: 'Velocidade',
  'tier.detail': 'Rápida: responde mais cedo e consome mais. Econômica: responde mais tarde e consome menos',
  'tier.default': 'Normal',
  'tier.flex': 'Econômica',
  'tier.priority': 'Rápida',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaAgentSwitches: SwitchesKey
  }
}

/** Dictionaries registered under {@link SWITCHES_NS}. */
export const switchDictionaries = { zh, en, ja, es, fr, de, ru, pt }
