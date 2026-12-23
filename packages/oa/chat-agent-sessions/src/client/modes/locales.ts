/** What the interface calls the modes of every agent, and how each agent keeps to them. */
export const MODES_NS = 'oaAgentModes'

const zh = {
  'level.ask-always': '每次都问',
  'level.ask-beyond-workspace': '工作区内不问',
  'level.reviewed': '自动审查',
  'level.never-ask': '完全访问',
  'practice.asks-before-changes': '改文件、跑会改东西或联网的命令、读项目外的文件、用 MCP 工具、上网查，都先问你；只看项目里的内容不问',
  'practice.asks-to-leave-read-only': '改文件、用 MCP 工具先问你。命令先在只能看的沙箱里跑，要改东西或联网会先失败，它再申请时才问你；读文件（项目外的也算）、搜网页不问',
  'practice.edits-unasked': '改项目里的文件、用 touch 和 rm 这类简单文件命令，直接做不问。会改东西的其他命令、联网、读项目外的文件、MCP 工具，仍会问你',
  'practice.works-in-sandbox': '改文件、跑命令都在沙箱里直接做，不问；沙箱只能改这个项目和临时目录，默认不能联网。要出沙箱、用 MCP 工具才问你',
  'practice.model-reviews': '本来该问你的，由另一个模型决定放不放行，不问你；项目里看文件、改文件直接做。审核用不了时一律不放行，走中转供应商时可能这样',
  'practice.model-reviews-leaving-sandbox': '在沙箱里改文件、跑命令直接做，不问也不审；沙箱只能改这个项目和临时目录，默认不能联网。要出沙箱、用 MCP 工具时，由另一个模型决定，不问你',
  'practice.unrestricted': '什么都不问，直接做；能改任何文件，也能联网。它向你提问、交计划时仍会等你',
  unknown: '这一档是新出的，OpenAtelier 还不认识；它可能不问你就动手',
} satisfies Record<string, string>

/** Keys of {@link MODES_NS}. */
export type ModesKey = keyof typeof zh

const en: Record<ModesKey, string> = {
  'level.ask-always': 'Always ask',
  'level.ask-beyond-workspace': 'Don’t ask inside the workspace',
  'level.reviewed': 'Automatic review',
  'level.never-ask': 'Full access',
  'practice.asks-before-changes': 'Asks before it edits files, runs commands that change something or go online, reads files outside the project, uses MCP tools or looks things up on the web. Looking at the project is not asked about',
  'practice.asks-to-leave-read-only': 'Asks before it edits files or uses MCP tools. Commands first run in a sandbox that can only look: one that changes something or goes online fails there, and you are asked when it applies to run it outside. Reading any file and searching the web are not asked about',
  'practice.edits-unasked': 'Edits project files and runs simple file commands such as touch and rm without asking. Still asks before other commands that change something, going online, reading files outside the project and using MCP tools',
  'practice.works-in-sandbox': 'Edits files and runs commands in a sandbox without asking. The sandbox can only change this project and temporary directories, and by default cannot go online. Asks before leaving it and before using MCP tools',
  'practice.model-reviews': 'What you would be asked is decided by another model, and you are not asked. Reading and editing in the project is done at once. While the reviewer cannot be reached nothing is let through, which may happen with a relay',
  'practice.model-reviews-leaving-sandbox': 'Edits files and runs commands in a sandbox at once, neither asked about nor reviewed. The sandbox can only change this project and temporary directories, and by default cannot go online. Another model decides about leaving it and about MCP tools, and you are not asked',
  'practice.unrestricted': 'Does everything without asking. It can change any file and go online. It still waits for you when it has a question or a plan',
  unknown: 'This mode is new and OpenAtelier does not know it yet. It may act without asking you',
}

const ja: Record<ModesKey, string> = {
  'level.ask-always': '毎回確認する',
  'level.ask-beyond-workspace': 'ワークスペース内は確認しない',
  'level.reviewed': '自動レビュー',
  'level.never-ask': 'フルアクセス',
  'practice.asks-before-changes': 'ファイルの変更、何かを変えるか通信するコマンド、プロジェクト外のファイルの読み取り、MCP ツール、ウェブの利用は、先に確認します。プロジェクトの中を見るだけなら確認しません',
  'practice.asks-to-leave-read-only': 'ファイルの変更と MCP ツールは先に確認します。コマンドはまず見るだけのサンドボックスで動かし、変更や通信は一度失敗して、外で動かす許可を求めるときに確認します。ファイルの読み取り（プロジェクト外も含む）とウェブ検索は確認しません',
  'practice.edits-unasked': 'プロジェクト内のファイルの変更と、touch や rm のような簡単なファイル操作は確認しません。何かを変えるほかのコマンド、通信、プロジェクト外のファイルの読み取り、MCP ツールは確認します',
  'practice.works-in-sandbox': 'ファイルの変更もコマンドも、サンドボックスの中で確認せずに行います。サンドボックスが変更できるのはこのプロジェクトと一時ディレクトリだけで、既定では通信できません。外に出るときと MCP ツールを使うときに確認します',
  'practice.model-reviews': '本来確認することは別のモデルが判断し、あなたには確認しません。プロジェクト内の読み取りと変更はそのまま行います。審査モデルが使えないときは何も許可されず、中継の提供元ではそうなることがあります',
  'practice.model-reviews-leaving-sandbox': 'サンドボックスの中での変更とコマンドは、確認も審査もせずに行います。サンドボックスが変更できるのはこのプロジェクトと一時ディレクトリだけで、既定では通信できません。外に出るときと MCP ツールは別のモデルが判断し、あなたには確認しません',
  'practice.unrestricted': '何も確認せずに実行します。どのファイルも変更でき、通信もできます。質問や計画があるときは、あなたの返事を待ちます',
  unknown: '新しいモードで、OpenAtelier はまだ知りません。確認せずに実行する可能性があります',
}

const es: Record<ModesKey, string> = {
  'level.ask-always': 'Preguntar siempre',
  'level.ask-beyond-workspace': 'No preguntar dentro del proyecto',
  'level.reviewed': 'Revisión automática',
  'level.never-ask': 'Acceso completo',
  'practice.asks-before-changes': 'Te pregunta antes de cambiar archivos, ejecutar comandos que cambian algo o se conectan, leer archivos de fuera del proyecto, usar herramientas MCP o consultar la web. No pregunta por mirar el propio proyecto',
  'practice.asks-to-leave-read-only': 'Te pregunta antes de cambiar archivos o usar herramientas MCP. Los comandos se ejecutan primero en un entorno donde solo pueden mirar: si cambian algo o se conectan, fallan, y te pregunta cuando pide ejecutarlos fuera. No pregunta por leer archivos ni por buscar en la web',
  'practice.edits-unasked': 'Cambia archivos del proyecto y ejecuta comandos simples como touch y rm sin preguntar. Sigue preguntando antes de otros comandos que cambian algo, de conectarse, de leer archivos de fuera del proyecto y de usar herramientas MCP',
  'practice.works-in-sandbox': 'Cambia archivos y ejecuta comandos en un entorno aislado sin preguntar. Ese entorno solo puede cambiar este proyecto y los directorios temporales, y por defecto no se conecta. Te pregunta antes de salir de él y de usar herramientas MCP',
  'practice.model-reviews': 'Lo que se te preguntaría lo decide otro modelo, y a ti no te pregunta. Leer y cambiar archivos del proyecto se hace directamente. Si el revisor no está disponible no se permite nada, lo que puede pasar con un proveedor intermediario',
  'practice.model-reviews-leaving-sandbox': 'Cambia archivos y ejecuta comandos en un entorno aislado directamente, sin preguntar ni revisar. Ese entorno solo puede cambiar este proyecto y los directorios temporales, y por defecto no se conecta. Otro modelo decide si sale de él y si usa herramientas MCP, y a ti no te pregunta',
  'practice.unrestricted': 'Lo hace todo sin preguntar. Puede cambiar cualquier archivo y conectarse a la red. Sigue esperándote cuando tiene una pregunta o un plan',
  unknown: 'Este modo es nuevo y OpenAtelier aún no lo conoce. Puede actuar sin preguntarte',
}

const fr: Record<ModesKey, string> = {
  'level.ask-always': 'Toujours demander',
  'level.ask-beyond-workspace': 'Ne pas demander dans le projet',
  'level.reviewed': 'Vérification automatique',
  'level.never-ask': 'Accès complet',
  'practice.asks-before-changes': 'Vous demande avant de modifier des fichiers, de lancer des commandes qui changent quelque chose ou se connectent, de lire des fichiers hors du projet, d’utiliser des outils MCP ou de consulter le web. Regarder le projet ne demande rien',
  'practice.asks-to-leave-read-only': 'Vous demande avant de modifier des fichiers ou d’utiliser des outils MCP. Les commandes s’exécutent d’abord dans un bac à sable en lecture seule : modifier ou se connecter y échoue, et il vous demande quand il veut en sortir. Lire des fichiers et chercher sur le web ne demande rien',
  'practice.edits-unasked': 'Modifie les fichiers du projet et lance des commandes simples comme touch et rm sans demander. Demande encore avant les autres commandes qui changent quelque chose, avant de se connecter, de lire des fichiers hors du projet et d’utiliser des outils MCP',
  'practice.works-in-sandbox': 'Modifie des fichiers et lance des commandes dans un bac à sable sans demander. Il ne peut modifier que ce projet et les dossiers temporaires et, par défaut, ne peut pas se connecter. Vous demande avant d’en sortir et d’utiliser des outils MCP',
  'practice.model-reviews': 'Un autre modèle décide de ce qui vous serait demandé, et rien ne vous est demandé. Lire et modifier dans le projet se fait directement. Si ce modèle est injoignable, rien n’est autorisé, ce qui peut arriver avec un relais',
  'practice.model-reviews-leaving-sandbox': 'Modifie des fichiers et lance des commandes dans un bac à sable directement, sans demande ni vérification. Il ne peut modifier que ce projet et les dossiers temporaires et, par défaut, ne peut pas se connecter. Un autre modèle décide s’il peut en sortir ou utiliser des outils MCP, sans vous demander',
  'practice.unrestricted': 'Fait tout sans demander. Peut modifier n’importe quel fichier et se connecter. Vous attend encore pour une question ou un plan',
  unknown: 'Ce mode est nouveau et OpenAtelier ne le connaît pas encore. Il peut agir sans vous demander',
}

const de: Record<ModesKey, string> = {
  'level.ask-always': 'Immer fragen',
  'level.ask-beyond-workspace': 'Im Projekt nicht fragen',
  'level.reviewed': 'Automatische Prüfung',
  'level.never-ask': 'Vollzugriff',
  'practice.asks-before-changes': 'Fragt dich, bevor er Dateien ändert, Befehle ausführt, die etwas ändern oder ins Netz gehen, Dateien außerhalb des Projekts liest, MCP-Tools nutzt oder im Web nachsieht. Das Projekt nur anzusehen, geht ohne Frage',
  'practice.asks-to-leave-read-only': 'Fragt dich, bevor er Dateien ändert oder MCP-Tools nutzt. Befehle laufen zuerst in einer Sandbox, die nur lesen kann: Was etwas ändert oder ins Netz geht, schlägt dort fehl, und er fragt dich, wenn er es außerhalb ausführen will. Dateien lesen und im Web suchen geht ohne Frage',
  'practice.edits-unasked': 'Ändert Dateien des Projekts und führt einfache Dateibefehle wie touch und rm ohne Frage aus. Fragt weiter vor anderen Befehlen, die etwas ändern, vor dem Netz, vor Dateien außerhalb des Projekts und vor MCP-Tools',
  'practice.works-in-sandbox': 'Ändert Dateien und führt Befehle in einer Sandbox ohne Frage aus. Sie kann nur dieses Projekt und temporäre Verzeichnisse ändern und standardmäßig nicht ins Netz. Fragt dich, bevor er sie verlässt oder MCP-Tools nutzt',
  'practice.model-reviews': 'Worüber du gefragt würdest, entscheidet ein anderes Modell; du wirst nicht gefragt. Lesen und Ändern im Projekt geschieht direkt. Ist der Prüfer nicht erreichbar, wird nichts zugelassen; das kann bei einem Relay vorkommen',
  'practice.model-reviews-leaving-sandbox': 'Ändert Dateien und führt Befehle in einer Sandbox direkt aus, ohne Frage und ohne Prüfung. Sie kann nur dieses Projekt und temporäre Verzeichnisse ändern und standardmäßig nicht ins Netz. Ob er sie verlässt oder MCP-Tools nutzt, entscheidet ein anderes Modell; du wirst nicht gefragt',
  'practice.unrestricted': 'Macht alles ohne Frage. Kann jede Datei ändern und ins Netz gehen. Bei einer Rückfrage oder einem Plan wartet er weiter auf dich',
  unknown: 'Dieser Modus ist neu, und OpenAtelier kennt ihn noch nicht. Er handelt vielleicht, ohne dich zu fragen',
}

const ru: Record<ModesKey, string> = {
  'level.ask-always': 'Всегда спрашивать',
  'level.ask-beyond-workspace': 'Не спрашивать внутри проекта',
  'level.reviewed': 'Автоматическая проверка',
  'level.never-ask': 'Полный доступ',
  'practice.asks-before-changes': 'Спрашивает вас, прежде чем менять файлы, выполнять команды, которые что-то меняют или выходят в сеть, читать файлы вне проекта, использовать инструменты MCP или обращаться к вебу. Просмотр самого проекта — без вопросов',
  'practice.asks-to-leave-read-only': 'Спрашивает вас, прежде чем менять файлы или использовать инструменты MCP. Команды сначала идут в песочнице только для чтения: изменения и сеть там не работают, и он спрашивает, когда просит выполнить их снаружи. Чтение файлов и поиск в вебе — без вопросов',
  'practice.edits-unasked': 'Меняет файлы проекта и выполняет простые команды вроде touch и rm без вопросов. По-прежнему спрашивает перед другими командами, которые что-то меняют, перед выходом в сеть, чтением файлов вне проекта и инструментами MCP',
  'practice.works-in-sandbox': 'Меняет файлы и выполняет команды в песочнице без вопросов. Она может менять только этот проект и временные каталоги и по умолчанию без сети. Спрашивает перед выходом из неё и перед инструментами MCP',
  'practice.model-reviews': 'То, о чём спросили бы вас, решает другая модель, вас не спрашивают. Чтение и изменение файлов проекта — сразу. Если проверяющая модель недоступна, ничего не разрешается; такое бывает у посредников',
  'practice.model-reviews-leaving-sandbox': 'Меняет файлы и выполняет команды в песочнице сразу, без вопросов и проверки. Она может менять только этот проект и временные каталоги и по умолчанию без сети. О выходе из неё и об инструментах MCP решает другая модель, вас не спрашивают',
  'practice.unrestricted': 'Делает всё без вопросов. Может менять любые файлы и выходить в сеть. Если у него вопрос или план, он по-прежнему ждёт вас',
  unknown: 'Это новый режим, OpenAtelier его ещё не знает. Он может действовать, не спрашивая вас',
}

const pt: Record<ModesKey, string> = {
  'level.ask-always': 'Sempre perguntar',
  'level.ask-beyond-workspace': 'Não perguntar dentro do projeto',
  'level.reviewed': 'Revisão automática',
  'level.never-ask': 'Acesso total',
  'practice.asks-before-changes': 'Pergunta antes de alterar arquivos, executar comandos que mudam algo ou usam a rede, ler arquivos fora do projeto, usar ferramentas MCP ou consultar a web. Só olhar o projeto não gera pergunta',
  'practice.asks-to-leave-read-only': 'Pergunta antes de alterar arquivos ou usar ferramentas MCP. Os comandos rodam primeiro em uma sandbox onde só podem olhar: o que muda algo ou usa a rede falha, e ele pergunta quando pede para rodar fora. Ler arquivos e pesquisar na web não gera pergunta',
  'practice.edits-unasked': 'Altera arquivos do projeto e executa comandos simples como touch e rm sem perguntar. Ainda pergunta antes de outros comandos que mudam algo, de usar a rede, de ler arquivos fora do projeto e de usar ferramentas MCP',
  'practice.works-in-sandbox': 'Altera arquivos e executa comandos em uma sandbox sem perguntar. Ela só pode mudar este projeto e os diretórios temporários e, por padrão, não usa a rede. Pergunta antes de sair dela e de usar ferramentas MCP',
  'practice.model-reviews': 'O que seria perguntado é decidido por outro modelo, e você não é consultado. Ler e alterar no projeto é feito direto. Se o revisor não estiver acessível nada é liberado, o que pode acontecer com um intermediário',
  'practice.model-reviews-leaving-sandbox': 'Altera arquivos e executa comandos em uma sandbox direto, sem perguntar nem revisar. Ela só pode mudar este projeto e os diretórios temporários e, por padrão, não usa a rede. Outro modelo decide sobre sair dela e usar ferramentas MCP, sem consultar você',
  'practice.unrestricted': 'Faz tudo sem perguntar. Pode alterar qualquer arquivo e usar a rede. Ainda espera por você quando tem uma pergunta ou um plano',
  unknown: 'Este modo é novo e o OpenAtelier ainda não o conhece. Ele pode agir sem perguntar a você',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaAgentModes: ModesKey
  }
}

/** Dictionaries registered under {@link MODES_NS}. */
export const modeDictionaries = { zh, en, ja, es, fr, de, ru, pt }
