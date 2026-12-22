/** What the interface calls the modes of every agent, and how each agent keeps to them. */
export const MODES_NS = 'oaAgentModes'

const zh = {
  'level.ask-always': '每次都问',
  'level.ask-beyond-workspace': '工作区内不问',
  'level.reviewed': '自动审查',
  'level.never-ask': '全部不问',
  'practice.asks-before-changes': '改东西、读项目外的文件、搜网页，都先问你；只看项目里的内容不问',
  'practice.asks-to-leave-read-only': '改文件先问你；命令先在只能看、不能改、不能联网的环境里跑，要改东西或联网再问你；看文件（项目外的也算）、搜网页不问',
  'practice.edits-unasked': '改项目里的文件不问，简单的文件命令也不问，包括删除、移动、覆盖；别的命令、读项目外的文件，仍先问你',
  'practice.works-in-sandbox': '在沙箱里改文件、跑命令都不问，要出沙箱才问你。沙箱是隔离环境，只能改这个项目和临时目录，默认不能联网',
  'practice.model-reviews': '本来该问你的，由另一个模型替你决定放不放行，不问你',
  'practice.model-reviews-leaving-sandbox': '在沙箱里改文件、跑命令都不问；要出沙箱时，由另一个模型替你决定，不问你。沙箱是隔离环境，只能改这个项目和临时目录，默认不能联网',
  'practice.unrestricted': '什么都不问，直接做；能改任何文件，也能联网',
  unknown: '这一档是新出的，OpenAtelier 还不认识；它可能不问你就动手',
} satisfies Record<string, string>

/** Keys of {@link MODES_NS}. */
export type ModesKey = keyof typeof zh

const en: Record<ModesKey, string> = {
  'level.ask-always': 'Always ask',
  'level.ask-beyond-workspace': 'Don’t ask inside the workspace',
  'level.reviewed': 'Automatic review',
  'level.never-ask': 'Never ask',
  'practice.asks-before-changes': 'Asks before it changes anything, reads files outside the project or searches the web. Looking at the project is not asked about',
  'practice.asks-to-leave-read-only': 'Asks before it edits files. Commands first run where they can only look, and it asks when they need to change something or go online. Reading any file and searching the web are not asked about',
  'practice.edits-unasked': 'Edits project files without asking, and runs simple file commands too, which includes deleting, moving and overwriting. Still asks before other commands and before reading files outside the project',
  'practice.works-in-sandbox': 'Edits files and runs commands in a sandbox without asking, and asks before leaving it. The sandbox is a closed-off environment that can only change this project and temporary directories, and by default cannot go online',
  'practice.model-reviews': 'Another model decides in your place about everything you would be asked. You are not asked',
  'practice.model-reviews-leaving-sandbox': 'Edits files and runs commands in a sandbox without asking. Another model decides in your place about leaving it. The sandbox is a closed-off environment that can only change this project and temporary directories, and by default cannot go online',
  'practice.unrestricted': 'Does everything without asking. It can change any file and go online',
  unknown: 'This mode is new and OpenAtelier does not know it yet. It may act without asking you',
}

const ja: Record<ModesKey, string> = {
  'level.ask-always': '毎回確認する',
  'level.ask-beyond-workspace': 'ワークスペース内は確認しない',
  'level.reviewed': '自動レビュー',
  'level.never-ask': '一切確認しない',
  'practice.asks-before-changes': 'ファイルの変更、何かを変えるコマンド、プロジェクト外のファイルの読み取り、ウェブ検索は、先に確認します。プロジェクトの中を見るだけなら確認しません',
  'practice.asks-to-leave-read-only': 'ファイルの変更は先に確認します。コマンドはまず、見るだけで変更も通信もできない環境で動かし、変更や通信が必要になったら確認します。ファイルの読み取り（プロジェクト外も含む）とウェブ検索は確認しません',
  'practice.edits-unasked': 'プロジェクト内のファイルの変更は確認しません。簡単なファイル操作のコマンドも、削除、移動、上書きを含めて確認しません。ほかのコマンドと、プロジェクト外のファイルの読み取りは確認します',
  'practice.works-in-sandbox': 'プロジェクト内のファイルの変更と、サンドボックス内でのコマンドは確認しません。サンドボックスは、このプロジェクトと一時ディレクトリだけを変更でき、既定では通信できない隔離環境です。その外に出るときだけ確認します',
  'practice.model-reviews': '本来確認することを、別のモデルが代わりに判断します。確認はしません',
  'practice.model-reviews-leaving-sandbox': 'プロジェクト内のファイルの変更と、サンドボックス内でのコマンドは確認しません。サンドボックスは、このプロジェクトと一時ディレクトリだけを変更でき、既定では通信できない隔離環境です。その外に出るかは、別のモデルが代わりに判断します',
  'practice.unrestricted': '何も確認せずに実行します。どのファイルも変更でき、通信もできます',
  unknown: '新しいモードで、OpenAtelier はまだ知りません。確認せずに実行する可能性があります',
}

const es: Record<ModesKey, string> = {
  'level.ask-always': 'Preguntar siempre',
  'level.ask-beyond-workspace': 'No preguntar dentro del proyecto',
  'level.reviewed': 'Revisión automática',
  'level.never-ask': 'No preguntar nunca',
  'practice.asks-before-changes': 'Te pregunta antes de cambiar archivos, ejecutar comandos que cambian algo, leer archivos de fuera del proyecto o buscar en la web. No pregunta por mirar el propio proyecto',
  'practice.asks-to-leave-read-only': 'Te pregunta antes de cambiar archivos. Los comandos se ejecutan primero donde solo pueden mirar, sin cambiar nada ni conectarse, y te pregunta cuando lo necesitan. No pregunta por leer archivos, también de fuera del proyecto, ni por buscar en la web',
  'practice.edits-unasked': 'Cambia archivos del proyecto sin preguntar, y también ejecuta comandos simples de archivos, incluso borrar, mover y sobrescribir. Sigue preguntando antes de otros comandos y de leer archivos de fuera del proyecto',
  'practice.works-in-sandbox': 'Cambia archivos del proyecto y ejecuta comandos en un entorno aislado sin preguntar. Ese entorno solo puede cambiar este proyecto y los directorios temporales, y por defecto no se conecta a la red. Te pregunta antes de salir de él',
  'practice.model-reviews': 'Otro modelo decide por ti todo lo que se te preguntaría. A ti no te pregunta',
  'practice.model-reviews-leaving-sandbox': 'Cambia archivos del proyecto y ejecuta comandos en un entorno aislado sin preguntar. Ese entorno solo puede cambiar este proyecto y los directorios temporales, y por defecto no se conecta a la red. Otro modelo decide por ti si puede salir de él',
  'practice.unrestricted': 'Lo hace todo sin preguntar. Puede cambiar cualquier archivo y conectarse a la red',
  unknown: 'Este modo es nuevo y OpenAtelier aún no lo conoce. Puede actuar sin preguntarte',
}

const fr: Record<ModesKey, string> = {
  'level.ask-always': 'Toujours demander',
  'level.ask-beyond-workspace': 'Ne pas demander dans le projet',
  'level.reviewed': 'Vérification automatique',
  'level.never-ask': 'Ne jamais demander',
  'practice.asks-before-changes': 'Vous demande avant de modifier des fichiers, de lancer des commandes qui changent quelque chose, de lire des fichiers hors du projet ou de chercher sur le web. Regarder le projet lui-même ne demande rien',
  'practice.asks-to-leave-read-only': 'Vous demande avant de modifier des fichiers. Les commandes s’exécutent d’abord là où elles peuvent seulement regarder, sans rien modifier ni se connecter, et il vous demande quand elles en ont besoin. Lire des fichiers, même hors du projet, et chercher sur le web ne demande rien',
  'practice.edits-unasked': 'Modifie les fichiers du projet sans demander, et lance aussi des commandes simples sur les fichiers, y compris supprimer, déplacer et écraser. Demande encore avant les autres commandes et avant de lire des fichiers hors du projet',
  'practice.works-in-sandbox': 'Modifie les fichiers du projet et lance des commandes dans un bac à sable sans demander. Ce bac à sable est un environnement isolé qui ne peut modifier que ce projet et les dossiers temporaires et, par défaut, ne peut pas se connecter. Vous demande avant d’en sortir',
  'practice.model-reviews': 'Un autre modèle décide à votre place de tout ce qui vous serait demandé. Rien ne vous est demandé',
  'practice.model-reviews-leaving-sandbox': 'Modifie les fichiers du projet et lance des commandes dans un bac à sable sans demander. Ce bac à sable est un environnement isolé qui ne peut modifier que ce projet et les dossiers temporaires et, par défaut, ne peut pas se connecter. Un autre modèle décide à votre place s’il peut en sortir',
  'practice.unrestricted': 'Fait tout sans demander. Peut modifier n’importe quel fichier et se connecter',
  unknown: 'Ce mode est nouveau et OpenAtelier ne le connaît pas encore. Il peut agir sans vous demander',
}

const de: Record<ModesKey, string> = {
  'level.ask-always': 'Immer fragen',
  'level.ask-beyond-workspace': 'Im Projekt nicht fragen',
  'level.reviewed': 'Automatische Prüfung',
  'level.never-ask': 'Nie fragen',
  'practice.asks-before-changes': 'Fragt dich, bevor er Dateien ändert, Befehle ausführt, die etwas ändern, Dateien außerhalb des Projekts liest oder im Web sucht. Das Projekt selbst nur anzusehen, geht ohne Frage',
  'practice.asks-to-leave-read-only': 'Fragt dich, bevor er Dateien ändert. Befehle laufen zuerst dort, wo sie nur lesen, aber nichts ändern und nicht ins Netz können; brauchen sie das, fragt er dich. Dateien zu lesen, auch außerhalb des Projekts, und im Web zu suchen, geht ohne Frage',
  'practice.edits-unasked': 'Ändert Dateien des Projekts ohne Frage und führt auch einfache Dateibefehle aus, darunter Löschen, Verschieben und Überschreiben. Fragt weiter vor anderen Befehlen und bevor er Dateien außerhalb des Projekts liest',
  'practice.works-in-sandbox': 'Ändert Dateien des Projekts und führt Befehle in einer Sandbox ohne Frage aus. Die Sandbox ist eine abgeschottete Umgebung, die nur dieses Projekt und temporäre Verzeichnisse ändern und standardmäßig nicht ins Netz kann. Fragt dich, bevor er sie verlässt',
  'practice.model-reviews': 'Ein anderes Modell entscheidet an deiner Stelle über alles, was du sonst gefragt würdest. Du wirst nicht gefragt',
  'practice.model-reviews-leaving-sandbox': 'Ändert Dateien des Projekts und führt Befehle in einer Sandbox ohne Frage aus. Die Sandbox ist eine abgeschottete Umgebung, die nur dieses Projekt und temporäre Verzeichnisse ändern und standardmäßig nicht ins Netz kann. Ob er sie verlassen darf, entscheidet ein anderes Modell an deiner Stelle',
  'practice.unrestricted': 'Macht alles ohne Frage. Kann jede Datei ändern und ins Netz gehen',
  unknown: 'Dieser Modus ist neu, und OpenAtelier kennt ihn noch nicht. Er handelt vielleicht, ohne dich zu fragen',
}

const ru: Record<ModesKey, string> = {
  'level.ask-always': 'Всегда спрашивать',
  'level.ask-beyond-workspace': 'Не спрашивать внутри проекта',
  'level.reviewed': 'Автоматическая проверка',
  'level.never-ask': 'Никогда не спрашивать',
  'practice.asks-before-changes': 'Спрашивает вас, прежде чем изменить файлы, выполнить команды, которые что-то меняют, прочитать файлы вне проекта или искать в интернете. Просмотр самого проекта — без вопросов',
  'practice.asks-to-leave-read-only': 'Спрашивает вас, прежде чем изменить файлы. Команды сначала выполняются там, где можно только смотреть, без изменений и без сети, а когда нужно большее, он спрашивает. Чтение файлов, в том числе вне проекта, и поиск в интернете — без вопросов',
  'practice.edits-unasked': 'Меняет файлы проекта без вопросов и выполняет простые команды с файлами, включая удаление, перемещение и перезапись. По-прежнему спрашивает перед другими командами и перед чтением файлов вне проекта',
  'practice.works-in-sandbox': 'Меняет файлы проекта и выполняет команды в песочнице без вопросов. Песочница — это изолированная среда, которая может менять только этот проект и временные каталоги и по умолчанию не имеет доступа к сети. Спрашивает вас перед выходом из неё',
  'practice.model-reviews': 'Всё, о чём спросили бы вас, за вас решает другая модель. Вас не спрашивают',
  'practice.model-reviews-leaving-sandbox': 'Меняет файлы проекта и выполняет команды в песочнице без вопросов. Песочница — это изолированная среда, которая может менять только этот проект и временные каталоги и по умолчанию не имеет доступа к сети. Можно ли из неё выйти, за вас решает другая модель',
  'practice.unrestricted': 'Делает всё без вопросов. Может менять любые файлы и выходить в сеть',
  unknown: 'Это новый режим, OpenAtelier его ещё не знает. Он может действовать, не спрашивая вас',
}

const pt: Record<ModesKey, string> = {
  'level.ask-always': 'Sempre perguntar',
  'level.ask-beyond-workspace': 'Não perguntar dentro do projeto',
  'level.reviewed': 'Revisão automática',
  'level.never-ask': 'Nunca perguntar',
  'practice.asks-before-changes': 'Pergunta antes de alterar arquivos, executar comandos que mudam algo, ler arquivos fora do projeto ou pesquisar na web. Só olhar o próprio projeto não gera pergunta',
  'practice.asks-to-leave-read-only': 'Pergunta antes de alterar arquivos. Os comandos rodam primeiro onde só podem olhar, sem mudar nada nem usar a rede, e ele pergunta quando precisam disso. Ler arquivos, também fora do projeto, e pesquisar na web não gera pergunta',
  'practice.edits-unasked': 'Altera arquivos do projeto sem perguntar e também executa comandos simples de arquivos, inclusive apagar, mover e sobrescrever. Ainda pergunta antes de outros comandos e de ler arquivos fora do projeto',
  'practice.works-in-sandbox': 'Altera arquivos do projeto e executa comandos em uma sandbox sem perguntar. A sandbox é um ambiente isolado que só pode mudar este projeto e os diretórios temporários e, por padrão, não acessa a rede. Pergunta antes de sair dela',
  'practice.model-reviews': 'Outro modelo decide por você tudo o que seria perguntado. Você não é consultado',
  'practice.model-reviews-leaving-sandbox': 'Altera arquivos do projeto e executa comandos em uma sandbox sem perguntar. A sandbox é um ambiente isolado que só pode mudar este projeto e os diretórios temporários e, por padrão, não acessa a rede. Outro modelo decide por você se ele pode sair dela',
  'practice.unrestricted': 'Faz tudo sem perguntar. Pode alterar qualquer arquivo e usar a rede',
  unknown: 'Este modo é novo e o OpenAtelier ainda não o conhece. Ele pode agir sem perguntar a você',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    oaAgentModes: ModesKey
  }
}

/** Dictionaries registered under {@link MODES_NS}. */
export const modeDictionaries = { zh, en, ja, es, fr, de, ru, pt }
