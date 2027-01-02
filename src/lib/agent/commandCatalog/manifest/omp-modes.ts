// Voci del catalogo per le modalita' operative, la gestione dei modelli
// e gli strumenti di controllo di omp.
//
// L'ordine esportato qui rispetta l'ordine di fabbrica stabilito nel contratto.
// fast, slow e prewalk hanno defaultPlacement come chip nella riga di stato (statusLine),
// coerentemente con il comportamento visibile dell'interfaccia di Studio.

import type { CommandManifestEntry } from '../types';

export const OMP_ENTRIES_MODES: readonly CommandManifestEntry[] = [
	{
		id: 'security',
		origin: 'omp',
		category: 'security',
		icon: 'IconLock',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '<plan|scan|status|cancel|scans|show|import|export|validate|compare|disposition>',
		text: {
			it: {
				title: 'Scansione sicurezza',
				summary:
					'Pianifica, avvia, convalida ed esporta revisioni di sicurezza native del codice e audit SARIF.',
				benefits: [
					'Crea piani di scansione immutabili ancorati allo snapshot esatto di Git e diff dei commit.',
					'Esegue verifiche isolate con reviewer dedicati producendo finding dettagliati e verificabili.',
					'Supporta importazione ed esportazione di report in formato standard SARIF e bundle Codex Security.'
				],
				examples: [
					{
						command: '/security plan',
						note: 'Crea un piano di revisione immutabile per lo scope specificato'
					},
					{
						command: '/security scan',
						note: 'Avvia l’audit di sicurezza nativo sul piano predisposto'
					},
					{
						command: '/security status',
						note: 'Mostra lo stato di avanzamento della scansione e i problemi rilevati'
					}
				],
				whenToUse:
					'Prima di merge critici o rilasci di produzione per verificare vulnerabilità, regressioni di sicurezza e dipendenze.'
			},
			en: {
				title: 'Security scan',
				summary:
					'Plan, run, inspect, validate, and export native security code audits and SARIF reports.',
				benefits: [
					'Creates immutable scan plans pinned to exact Git snapshots and revision diffs.',
					'Executes isolated reviews with dedicated agents producing verified, reproducible findings.',
					'Supports importing and exporting standard SARIF reports and Codex Security bundles.'
				],
				examples: [
					{
						command: '/security plan',
						note: 'Create an immutable security review plan for the chosen scope'
					},
					{
						command: '/security scan',
						note: 'Start the native security audit using the prepared plan'
					},
					{
						command: '/security status',
						note: 'Inspect running operation progress and identified findings'
					}
				],
				whenToUse:
					'Before major merges or production releases to detect vulnerabilities, security regressions, and insecure patterns.'
			}
		}
	},
	{
		id: 'model',
		origin: 'omp',
		category: 'models',
		icon: 'IconModels',
		control: 'action',
		supported: [
			{ zone: 'toolbar', form: 'chip' },
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		text: {
			it: {
				title: 'Modello attivo',
				summary:
					'Mostra il modello attualmente in uso nella sessione, il provider associato e le specifiche attive.',
				benefits: [
					'Conferma rapida dell’identificatore esatto del modello e della dimensione della finestra di contesto.',
					'Verifica trasparente delle credenziali del provider e dei parametri di inferenza correnti.'
				],
				examples: [
					{
						command: '/model',
						note: 'Stampa le informazioni complete sul modello selezionato per la sessione'
					}
				],
				whenToUse:
					'Quando vuoi verificare al volo quale modello sta per elaborare il prompt prima di inviare un compito impegnativo.'
			},
			en: {
				title: 'Active model',
				summary:
					'Displays the model currently selected for this session, its provider, and runtime parameters.',
				benefits: [
					'Instantly confirms the exact model identifier and available context window size.',
					'Provides full transparency on active provider credentials and inference parameters.'
				],
				examples: [
					{
						command: '/model',
						note: 'Print complete details for the active session model'
					}
				],
				whenToUse:
					'Whenever you need to verify which model is active before submitting complex or high-token tasks.'
			}
		}
	},
	{
		id: 'switch',
		origin: 'omp',
		category: 'models',
		icon: 'IconCycle',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[model]',
		text: {
			it: {
				title: 'Cambia modello sessione',
				summary:
					'Cambia il modello solo per la sessione corrente, senza alterare la configurazione globale salvata.',
				benefits: [
					'Permette di testare un modello diverso al volo senza toccare i file di configurazione.',
					'Supporta nomi canonici, alias parziali (opus, gpt-5) e riferimenti ai ruoli (@slow, @smol).'
				],
				examples: [
					{
						command: '/switch openai/gpt-5.2',
						note: 'Passa a GPT-5.2 per le successive risposte di questa sessione'
					},
					{
						command: '/switch claude-sonnet-4-5',
						note: 'Seleziona Claude Sonnet usando la ricerca rapida per nome'
					}
				],
				whenToUse:
					'Quando un passaggio specifico richiede una capacità di ragionamento differente o un provider alternativo.'
			},
			en: {
				title: 'Switch session model',
				summary:
					'Switches the model for the current session only, leaving global saved configuration untouched.',
				benefits: [
					'Test or leverage a different model on the fly without editing persistent config files.',
					'Accepts canonical IDs, fuzzy aliases (opus, gpt-5), and configured role names (@slow, @smol).'
				],
				examples: [
					{
						command: '/switch openai/gpt-5.2',
						note: 'Switch to GPT-5.2 for subsequent turns in this session'
					},
					{
						command: '/switch claude-sonnet-4-5',
						note: 'Select Claude Sonnet using fuzzy model matching'
					}
				],
				whenToUse:
					'When a particular turn requires a different reasoning capability or an alternate provider without changing project defaults.'
			}
		}
	},
	{
		id: 'fast',
		origin: 'omp',
		category: 'modes',
		icon: 'IconFastMode',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: { zone: 'statusLine', form: 'chip' },
		argsHint: '[on|off|ultra]',
		text: {
			it: {
				title: 'Modalità veloce',
				summary:
					'Attiva o disattiva il tier di servizio prioritario o ultrafast sui provider compatibili.',
				benefits: [
					'Abbassa nettamente la latenza iniziale e accelera i tempi di completamento delle risposte.',
					'Assegna priorità di elaborazione sui server del provider saltando le code standard nelle ore di picco.',
					'Si alterna in modo pulito ed esclusivo con la modalità lenta senza richiedere cambio modello.'
				],
				examples: [
					{
						command: '/fast',
						note: 'Alterna l’attivazione della modalità veloce per la sessione'
					},
					{
						command: '/fast ultra',
						note: 'Richiede il livello Ultrafast con throughput massimizzato per i modelli che lo supportano'
					},
					{
						command: '/session info',
						note: 'Verifica se la corsia prioritaria è attiva, in pausa o non supportata dal modello'
					}
				],
				whenToUse:
					'Ideale per sessioni di debugging interattivo, modifiche rapide e risposte istantanee quando il provider offre code prioritari.'
			},
			en: {
				title: 'Fast mode',
				summary:
					'Toggles priority or ultrafast service tiers on supported model providers.',
				benefits: [
					'Significantly reduces first-token latency and accelerates overall response turnaround.',
					'Grants higher server processing priority, bypassing shared queues during peak hours.',
					'Seamlessly alternates with slow mode without requiring any model change.'
				],
				examples: [
					{
						command: '/fast',
						note: 'Toggle fast mode on or off for this session'
					},
					{
						command: '/fast ultra',
						note: 'Request maximum throughput Ultrafast tier where supported by the provider'
					},
					{
						command: '/session info',
						note: 'Check whether priority tier is active, paused, or unsupported by active model'
					}
				],
				whenToUse:
					'Ideal for interactive debugging loops, quick edits, and rapid fixes when you want minimum turnaround latency.'
			}
		}
	},
	{
		id: 'ultrafast',
		origin: 'omp',
		category: 'modes',
		icon: 'IconFastMode',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[on|off]',
		text: {
			it: {
				title: 'Modalità Ultrafast',
				summary: 'Attiva o disattiva il tier di servizio Ultrafast sui modelli della famiglia OpenAI che lo supportano.',
				benefits: [
					'Massimizza la velocità di generazione sui modelli OpenAI compatibili.',
					'Si attiva con un solo comando, senza passare da /fast ultra.'
				],
				examples: [
					{
						command: '/ultrafast',
						note: 'Alterna la modalità Ultrafast per la sessione'
					},
					{
						command: '/ultrafast off',
						note: 'Torna al tier di servizio normale'
					},
					{
						command: '/session info',
						note: 'Verifica se Ultrafast è attiva o non disponibile per il modello corrente'
					}
				],
				whenToUse:
					'Quando lavori con un modello OpenAI che offre Ultrafast e vuoi le risposte più rapide possibili, accettandone il costo.'
			},
			en: {
				title: 'Ultrafast mode',
				summary: 'Toggles the Ultrafast service tier on supported OpenAI-family models.',
				benefits: [
					'Maximizes generation speed on compatible OpenAI models.',
					'One command, without going through /fast ultra.'
				],
				examples: [
					{
						command: '/ultrafast',
						note: 'Toggle Ultrafast mode for this session'
					},
					{
						command: '/ultrafast off',
						note: 'Go back to the normal service tier'
					},
					{
						command: '/session info',
						note: 'Check whether Ultrafast is active or unavailable for the current model'
					}
				],
				whenToUse:
					'When working with an OpenAI model that offers Ultrafast and you want the fastest possible responses, accepting the cost.'
			}
		}
	},
	{
		id: 'slow',
		origin: 'omp',
		category: 'modes',
		icon: 'IconSlowMode',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: { zone: 'statusLine', form: 'chip' },
		argsHint: '[on|off]',
		text: {
			it: {
				title: 'Modalità lenta (Flex)',
				summary:
					'Attiva la modalità a bassa priorità o tier Flex per risparmiare costi e preservare le quote orarie.',
				benefits: [
					'Riduce i costi sfruttando sconti per elaborazione in differita o code a bassa priorità (es. OpenAI Flex).',
					'Permette di continuare a lavorare con modelli Anthropic quando si raggiunge il limite standard di sessione.',
					'Disattiva automaticamente la modalità veloce per evitare conflitti tra livelli di servizio.'
				],
				examples: [
					{
						command: '/slow',
						note: 'Alterna l’attivazione della modalità lenta'
					},
					{
						command: '/slow on',
						note: 'Attiva il tier Flex o la bassa priorità sul provider attivo'
					},
					{
						command: '/slow off',
						note: 'Torna al servizio standard; lo stato si legge con /session info'
					}
				],
				whenToUse:
					'Consigliata per compiti pesanti non urgenti, grandi refactoring in background o per preservare il budget di token.'
			},
			en: {
				title: 'Slow mode (Flex)',
				summary:
					'Toggles low-priority or Flex tiers to reduce spending and extend usage quotas.',
				benefits: [
					'Reduces inference costs by leveraging off-peak or deferred pricing tiers (such as OpenAI Flex).',
					'Enables continued work on Anthropic models even after reaching standard session rate limits.',
					'Automatically disarms fast mode to prevent contradictory tier selections.'
				],
				examples: [
					{
						command: '/slow',
						note: 'Toggle slow mode on or off'
					},
					{
						command: '/slow on',
						note: 'Enable Flex tier or low-priority execution on the active provider'
					},
					{
						command: '/slow off',
						note: 'Back to standard service; check the state with /session info'
					}
				],
				whenToUse:
					'Recommended for heavy non-urgent jobs, large background refactors, or preserving quotas across long working days.'
			}
		}
	},
	{
		id: 'skillful',
		origin: 'omp',
		category: 'modes',
		icon: 'IconSkill',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[on|off|status]',
		text: {
			it: {
				title: 'Elenco skill nel prompt',
				summary:
					'Controlla se l’elenco delle skill scoperte viene incluso nel prompt di sistema della sessione.',
				benefits: [
					'Disattivando l’elenco si risparmiano centinaia di token di contesto a ogni richiesta.',
					'Attivandolo permette al modello di scoprire e invocare gli schemi operativi specialistici del progetto.'
				],
				examples: [
					{
						command: '/skillful',
						note: 'Alterna l’inclusione delle skill nel prompt'
					},
					{
						command: '/skillful off',
						note: 'Esclude l’elenco delle skill per ridurre al minimo il prompt iniziale'
					},
					{
						command: '/skillful status',
						note: 'Mostra se l’elenco delle skill è attualmente visibile al modello'
					}
				],
				whenToUse:
					'Disattiva quando svolgi compiti diretti o hai una finestra di contesto ridotta; attiva se fai affidamento su skill custom.'
			},
			en: {
				title: 'Skill listing',
				summary:
					'Toggles whether discovered skills are injected into the session system prompt.',
				benefits: [
					'Disabling saves hundreds of prompt tokens on every turn when skills are unneeded.',
					'Enabling ensures the assistant discovers specialized project skills and invocation triggers.'
				],
				examples: [
					{
						command: '/skillful',
						note: 'Toggle skill listing inclusion for this session'
					},
					{
						command: '/skillful off',
						note: 'Omit skills listing to minimize system prompt token overhead'
					},
					{
						command: '/skillful status',
						note: 'Check whether skill definitions are currently exposed to the model'
					}
				],
				whenToUse:
					'Turn off to preserve tokens during simple editing sessions; turn on when working with specialized domain skills.'
			}
		}
	},
	{
		id: 'extended-context',
		origin: 'omp',
		category: 'modes',
		icon: 'IconContextWindow',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[on|off|status]',
		text: {
			it: {
				title: 'Finestra di contesto estesa',
				summary:
					'Abilita o disabilita finestre di contesto extra-large per i modelli che offrono tier estesi a tariffa differenziata.',
				benefits: [
					'Consente di caricare interi codebase, file voluminosi o cronologie prolungate nella stessa sessione.',
					'Mantenendola disattivata si evitano sovrapprezzi e tariffe maggiorate applicate da alcuni provider per finestre XL.'
				],
				examples: [
					{
						command: '/extended-context',
						note: 'Alterna la finestra di contesto estesa per la sessione'
					},
					{
						command: '/extended-context on',
						note: 'Abilita la finestra estesa massima supportata dal modello'
					},
					{
						command: '/extended-context status',
						note: 'Verifica lo stato della finestra e la dimensione massima effettiva'
					}
				],
				whenToUse:
					'Da attivare quando occorre elaborare enormi moli di log, documentazione vasta o refactoring trasversali su molti file.'
			},
			en: {
				title: 'Extended context',
				summary:
					'Toggles extra-large context windows for models that offer extended context tiers.',
				benefits: [
					'Allows loading massive codebases, long transcripts, or large documents in a single turn.',
					'Keeping it off prevents provider premium surcharge pricing on extra-large token windows.'
				],
				examples: [
					{
						command: '/extended-context',
						note: 'Toggle extended context window for this session'
					},
					{
						command: '/extended-context on',
						note: 'Enable the maximum supported extended context window'
					},
					{
						command: '/extended-context status',
						note: 'Inspect current extended context status and maximum token window'
					}
				],
				whenToUse:
					'Enable when ingesting extensive documentation, whole-repository contexts, or large diffs; leave off for everyday edits.'
			}
		}
	},
	{
		id: 'computer',
		origin: 'omp',
		category: 'modes',
		icon: 'IconInspect',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[on|off]',
		text: {
			it: {
				title: 'Automazione desktop (Computer use)',
				summary:
					'Abilita o disabilita il controllo del desktop host, l’acquisizione di finestre e l’albero di accessibilità.',
				benefits: [
					'Consente all’agente di interagire con applicazioni native, scattare screenshot e simulare input.',
					'Isolamento e sicurezza: mantenuto spento previene qualsiasi interazione involontaria con il desktop del sistema operativo.'
				],
				examples: [
					{
						command: '/computer',
						note: 'Alterna il preludio computer use nella sessione'
					},
					{
						command: '/computer on',
						note: 'Abilita l’automazione desktop per testare o interagire con app native'
					},
					{
						command: '/session info',
						note: 'Verifica lo stato del preludio e i permessi del sistema operativo'
					}
				],
				whenToUse:
					'Quando devi automatizzare o collaudare interfacce desktop native, simulatori o finestre non pilotabili via browser web.'
			},
			en: {
				title: 'Computer use',
				summary:
					'Toggles host desktop automation, window capture, native input, and accessibility tree inspection.',
				benefits: [
					'Enables the agent to inspect application windows, take screenshots, and send native input.',
					'Provides safety by keeping desktop control off until deliberately required by the workflow.'
				],
				examples: [
					{
						command: '/computer',
						note: 'Toggle computer use prelude for this session'
					},
					{
						command: '/computer on',
						note: 'Enable desktop automation to interact with native GUI applications'
					},
					{
						command: '/session info',
						note: 'Check current computer use status and OS accessibility permissions'
					}
				],
				whenToUse:
					'When automating native desktop software, inspecting GUI layout states, or driving applications outside the terminal.'
			}
		}
	},
	{
		id: 'ratchet',
		origin: 'omp',
		category: 'modes',
		icon: 'IconTarget',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[flow and goal]',
		text: {
			it: {
				title: 'Ottimizzazione eval (Ratchet)',
				summary:
					'Costruisce un benchmark di valutazione per un flusso LLM ed esegue un ciclo di hillclimbing non presidiato.',
				benefits: [
					'Affina automaticamente prompt, tool e regole confrontando i risultati con criteri di successo oggettivi.',
					'Elimina la necessità di test manuali ripetitivi per far convergere un agente su metriche di qualità elevate.'
				],
				examples: [
					{
						command: '/ratchet',
						note: 'Mostra lo stato dell’ottimizzazione o avvia il flusso predefinito'
					},
					{
						command: '/ratchet pipeline-estrazione massimizza recall json',
						note: 'Configura ed esegue un hillclimb guidato dall’obiettivo indicato'
					}
				],
				whenToUse:
					'Quando progetti pipeline di agenti o prompt strutturati e vuoi trovare automaticamente la formulazione ottimale.'
			},
			en: {
				title: 'Ratchet eval optimization',
				summary:
					'Builds or reuses an evaluation harness for an LLM flow, then hillclimbs it unattended.',
				benefits: [
					'Automatically refines prompts, tools, and rules against objective benchmark assertions.',
					'Eliminates tedious manual trial-and-error when optimizing agent accuracy and consistency.'
				],
				examples: [
					{
						command: '/ratchet',
						note: 'Display optimization status or launch default eval loop'
					},
					{
						command: '/ratchet extraction-pipeline maximize json recall',
						note: 'Configure and launch an unattended hillclimb with the specified goal'
					}
				],
				whenToUse:
					'When crafting structured agent flows or complex prompts and aiming for automated convergence on the best performance.'
			}
		}
	},
	{
		id: 'prewalk',
		origin: 'omp',
		category: 'modes',
		icon: 'IconPrewalk',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: { zone: 'statusLine', form: 'chip' },
		argsHint: '[into] | restart [from] [into] | off',
		text: {
			it: {
				title: 'Passaggio rapido (Prewalk)',
				summary:
					'Innesca un passaggio automatico dal modello principale a un modello di destinazione (predefinito @smol) al primo edit del codice. Il pulsante e /prewalk aprono una scheda con stato e destinazione.',
				benefits: [
					'Sfrutta l’intelligenza di un modello di punta per esplorare il repository e impostare la checklist todo.',
					'Passa in automatico al modello scelto (un ruolo come @smol o un modello preciso) appena inizia la fase di scrittura dei file.',
					'Ripetibile con restart: torna al modello di pianificazione e riarma il passaggio per un nuovo ciclo.'
				],
				examples: [
					{
						command: '/prewalk',
						note: 'Attiva il passaggio verso la destinazione salvata e mostra la scheda per cambiarla'
					},
					{
						command: '/prewalk @task',
						note: 'Attiva il passaggio verso un altro ruolo o modello, solo per questa chat'
					},
					{
						command: '/prewalk restart',
						note: 'Ritorna al modello di partenza (predefinito @default) e riarma il passaggio'
					},
					{
						command: '/prewalk off',
						note: 'Annulla il passaggio pianificato mantenendo il modello corrente'
					}
				],
				whenToUse:
					'Fondamentale nei task complessi: concentri i token di ragionamento su analisi e piano, lasciando la stesura a un modello veloce.'
			},
			en: {
				title: 'Prewalk handoff',
				summary:
					'Arms a one-shot handoff from the planning model to a target model (default @smol) at the first workspace edit. The button and /prewalk open a card with its state and target.',
				benefits: [
					'Invests a frontier model’s reasoning into repository exploration and task planning.',
					'Hands file editing to the chosen model (a role such as @smol or an exact model) as soon as editing begins.',
					'Easily repeatable with restart to return to the planning model and re-arm the handoff.'
				],
				examples: [
					{
						command: '/prewalk',
						note: 'Arm the handoff to the saved target and show the card to change it'
					},
					{
						command: '/prewalk @task',
						note: 'Arm the handoff to another role or model, for this chat only'
					},
					{
						command: '/prewalk restart',
						note: 'Return to the planning model (default @default) and re-arm the handoff'
					},
					{
						command: '/prewalk off',
						note: 'Cancel the pending handoff without changing the currently active model'
					}
				],
				whenToUse:
					'Essential for larger tasks: spend reasoning tokens on architecture and planning, then let a fast model implement the diffs.'
			}
		}
	},
	{
		id: 'modelpreset',
		origin: 'omp',
		category: 'models',
		icon: 'IconSparkles',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[list|save|switch|clear|delete] [name]',
		text: {
			it: {
				title: 'Preset di modelli',
				summary:
					'Salva, sceglie ed elenca preset nominati di ruoli modello e livelli di thinking. Il preset scelto vale per le nuove sessioni; i ruoli che non specifica restano quelli configurati.',
				benefits: [
					'Passa all’istante da un assetto di sviluppo quotidiano economico a uno ad altissimo ragionamento.',
					'Configura in un colpo solo i ruoli default, smol, slow e advisor.'
				],
				examples: [
					{
						command: '/modelpreset list',
						note: 'Elenca tutti i preset di modelli salvati'
					},
					{
						command: '/modelpreset save deep-review',
						note: 'Salva l’attuale configurazione di ruoli ed effort con il nome indicato'
					},
					{
						command: '/modelpreset switch deep-review',
						note: 'Usa il preset per le nuove sessioni, senza riscrivere i ruoli configurati'
					},
					{
						command: '/modelpreset clear',
						note: 'Torna ai ruoli configurati, senza preset'
					}
				],
				whenToUse:
					'Quando alterni frequentemente scenari di lavoro diversi, come stesura rapida di codice o audit architetturali complessi.'
			},
			en: {
				title: 'Model presets',
				summary:
					'Saves, selects, and lists named presets of model roles and thinking levels. The selected preset applies to new sessions; roles it omits keep their configured models.',
				benefits: [
					'Instantly toggles between curated configurations for fast daily edits versus heavy reasoning.',
					'Updates default, smol, slow, and advisor roles together in a single command.'
				],
				examples: [
					{
						command: '/modelpreset list',
						note: 'List all saved model role presets'
					},
					{
						command: '/modelpreset save deep-review',
						note: 'Save current model roles and effort under the given preset name'
					},
					{
						command: '/modelpreset switch deep-review',
						note: 'Use the preset for new sessions without rewriting the configured roles'
					},
					{
						command: '/modelpreset clear',
						note: 'Return to the configured roles, without a preset'
					}
				],
				whenToUse:
					'When frequently switching between fast lightweight workflows and rigorous multi-model review setups.'
			}
		}
	},
	{
		id: 'effort',
		origin: 'omp',
		category: 'models',
		icon: 'IconBrain',
		control: 'picker',
		supported: [
			{ zone: 'toolbar', form: 'chip' },
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[off|minimal|low|medium|high|xhigh|max|auto]',
		text: {
			it: {
				title: 'Livello di ragionamento (Effort)',
				summary:
					'Imposta o mostra il budget di thinking e riflessione per i modelli dotati di ragionamento esteso.',
				benefits: [
					'Modula la profondità di pensiero in proporzione alla difficoltà del problema affrontato.',
					'Riduce tempi di attesa e consumo di token sui task semplici, o spinge il thinking al massimo per bug insidiosi.'
				],
				examples: [
					{
						command: '/effort high',
						note: 'Imposta un budget di ragionamento profondo (~16k token di thinking)'
					},
					{
						command: '/effort off',
						note: 'Disattiva il thinking per ottenere risposte dirette e immediate'
					},
					{
						command: '/effort auto',
						note: 'Consente al modello o provider di calibrare automaticamente il thinking per ogni prompt'
					}
				],
				whenToUse:
					'Usa low o off per modifiche testuali o stili CSS; aumenta a high o xhigh per logiche concorrenti, algoritmi e refactor critici.'
			},
			en: {
				title: 'Reasoning effort',
				summary:
					'Sets or displays thinking effort and reasoning token budget for capable models.',
				benefits: [
					'Calibrates thinking depth to match the specific problem complexity.',
					'Saves latency and cost on simple edits while unlocking deep analysis for intricate challenges.'
				],
				examples: [
					{
						command: '/effort high',
						note: 'Set deep reasoning budget (~16k thinking tokens)'
					},
					{
						command: '/effort off',
						note: 'Disable thinking for immediate direct answers'
					},
					{
						command: '/effort auto',
						note: 'Let the model or provider dynamically calibrate thinking per prompt'
					}
				],
				whenToUse:
					'Use low or off for straightforward edits and boilerplate; dial up to high or max for tricky race conditions and algorithms.'
			}
		}
	},
	{
		id: 'sampling',
		origin: 'omp',
		category: 'models',
		icon: 'IconSampling',
		control: 'none',
		supported: [],
		defaultPlacement: null,
		argsHint: '[temperature|top_p|top_k] [value|default]',
		text: {
			it: {
				title: 'Parametri di campionamento',
				summary:
					'Mostra o imposta temperature, top_p e top_k per la sessione corrente; il supporto dipende dal provider.',
				benefits: [
					'Regola la variabilità delle risposte senza cambiare modello né configurazione globale.',
					"L'override resta salvato con la sessione e si toglie con default."
				],
				examples: [
					{ command: '/sampling', note: 'Mostra i tre valori attuali' },
					{ command: '/sampling temperature 0.2', note: 'Risposte più deterministiche in questa sessione' },
					{ command: '/sampling top_p default', note: "Toglie l'override di top_p" }
				],
				whenToUse:
					'Quando un modello divaga o ripete troppo e vuoi provare un campionamento diverso solo in questa chat.'
			},
			en: {
				title: 'Sampling parameters',
				summary:
					'Shows or sets temperature, top_p and top_k for the current session; provider support varies.',
				benefits: [
					'Tunes how varied replies are without changing model or global settings.',
					'The override is saved with the session and cleared with default.'
				],
				examples: [
					{ command: '/sampling', note: 'Show the three current values' },
					{ command: '/sampling temperature 0.2', note: 'More deterministic replies in this session' },
					{ command: '/sampling top_p default', note: 'Clear the top_p override' }
				],
				whenToUse:
					'When a model wanders or repeats itself and you want to try different sampling in this chat only.'
			}
		}
	},
	{
		id: 'dose',
		origin: 'omp',
		category: 'models',
		icon: 'IconBrain',
		control: 'none',
		supported: [],
		defaultPlacement: null,
		argsHint: '[preset[*scale] | L<layer>N<neuron>±<dose> ... | off]',
		text: {
			it: {
				title: 'Dosaggio dei neuroni',
				summary:
					'Spinge singoli neuroni del modello nella sessione corrente, con un preset o uno per uno. Funziona solo sui modelli che lo supportano, come Muse Glimmer 1.5 su Stencil Cloud.',
				benefits: [
					'I preset si possono attenuare e combinare senza conoscere i singoli neuroni.',
					'Il dosaggio resta quando riprendi la sessione e vale solo con il modello per cui lo hai impostato.'
				],
				examples: [
					{ command: '/dose', note: 'Mostra il dosaggio attivo o i preset disponibili' },
					{ command: '/dose cheese*0.5 caps', note: 'Combina due preset, il primo a metà intensità' },
					{ command: '/dose L43N1087+0.2', note: 'Spinge un solo neurone; un valore negativo lo spinge al contrario' },
					{ command: '/dose off', note: 'Toglie ogni dosaggio' }
				],
				whenToUse:
					'Per esperimenti sul comportamento di un modello compatibile. Ogni modifica fa ripartire la cache del prompt della conversazione.'
			},
			en: {
				title: 'Neuron doses',
				summary:
					'Pushes single neurons of the model in the current session, by preset or one by one. Works only on models that support it, such as Muse Glimmer 1.5 on Stencil Cloud.',
				benefits: [
					'Presets can be scaled and mixed without knowing the individual neurons.',
					'Doses survive resuming the session and apply only with the model they were set for.'
				],
				examples: [
					{ command: '/dose', note: 'Show the active doses or the available presets' },
					{ command: '/dose cheese*0.5 caps', note: 'Mix two presets, the first at half strength' },
					{ command: '/dose L43N1087+0.2', note: 'Push a single neuron; a negative value pushes the other way' },
					{ command: '/dose off', note: 'Remove every dose' }
				],
				whenToUse:
					'For experiments on how a compatible model behaves. Each change starts a new prompt cache for the conversation.'
			}
		}
	},
	{
		id: 'text-tools',
		origin: 'omp',
		category: 'security',
		icon: 'IconWarning',
		control: 'none',
		supported: [],
		defaultPlacement: null,
		argsHint: '[on|off|reset|status]',
		text: {
			it: {
				title: 'Strumenti scritti come testo',
				summary:
					'Decide se eseguire le chiamate a strumenti che il modello corrente scrive come testo. Pericoloso: un file, una pagina web o un’immagine possono indurre il modello a scriverne una.',
				benefits: [
					'Rende utilizzabili i modelli che sanno chiamare strumenti solo scrivendoli come testo.',
					'La scelta è salvata per il singolo modello e si può annullare; di norma queste chiamate sono rifiutate.'
				],
				examples: [
					{ command: '/text-tools status', note: 'Dice se le chiamate scritte come testo vengono eseguite' },
					{ command: '/text-tools on', note: 'Pericoloso: le esegue per questo modello, anche nelle sessioni future' },
					{ command: '/text-tools off', note: 'Le rifiuta senza altri avvisi' },
					{ command: '/text-tools reset', note: 'Dimentica la scelta salvata per questo modello' }
				],
				whenToUse:
					'Solo se un modello di cui ti fidi non ha altro modo di usare gli strumenti. I provider che supportano le chiamate normali non lo permettono.'
			},
			en: {
				title: 'Tools written as text',
				summary:
					'Decides whether to run tool calls the current model writes as text. Dangerous: a file, a web page or an image can get the model to write one.',
				benefits: [
					'Makes models usable when they can call tools only by writing them as text.',
					'The choice is saved per model and can be undone; by default these calls are refused.'
				],
				examples: [
					{ command: '/text-tools status', note: 'Show whether calls written as text run' },
					{ command: '/text-tools on', note: 'Dangerous: run them for this model, in future sessions too' },
					{ command: '/text-tools off', note: 'Refuse them without further notices' },
					{ command: '/text-tools reset', note: 'Forget the choice saved for this model' }
				],
				whenToUse:
					'Only when a model you trust has no other way to use tools. Providers that support regular tool calls do not allow it.'
			}
		}
	},
	{
		id: 'advisor',
		origin: 'omp',
		category: 'modes',
		icon: 'IconRoleAdvisor',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[on|off|status|dump [raw]|configure]',
		text: {
			it: {
				title: 'Revisore watchdog (Advisor)',
				summary:
					'Attiva un modello revisore indipendente che osserva l’agente in tempo reale e inserisce consigli e correzioni.',
				benefits: [
					'Intercetta allucinazioni, regressioni o scelte architetturali errate prima che i file vengano modificati.',
					'Lavora in background senza rallentare il flusso principale a meno di anomalie critiche (blocker).',
					'Personalizzabile tramite WATCHDOG.md per dare priorità ai requisiti e ai pericoli specifici del progetto.'
				],
				examples: [
					{
						command: '/advisor on',
						note: 'Attiva il revisore watchdog per la sessione corrente'
					},
					{
						command: '/advisor status',
						note: 'Mostra stato, modello in uso, consumo di token e note emesse dall’advisor'
					},
					{
						command: '/advisor dump',
						note: 'Copia negli appunti il transcript sintetico dei pareri del revisore'
					}
				],
				whenToUse:
					'Consigliato durante refactoring delicati o task autonomi prolungati per avere un secondo parere autorevole in tempo reale.'
			},
			en: {
				title: 'Advisor watchdog',
				summary:
					'Attaches an independent reviewer model that monitors the conversation and injects guidance.',
				benefits: [
					'Catches hallucinations, regressions, and design mismatches before flawed diffs are committed.',
					'Operates asynchronously in the background, only interrupting the loop on critical blockers.',
					'Configurable with WATCHDOG.md instructions to emphasize repository-specific safety checks.'
				],
				examples: [
					{
						command: '/advisor on',
						note: 'Enable the advisor reviewer for this session'
					},
					{
						command: '/advisor status',
						note: 'Inspect advisor runtime status, model, token usage, and costs'
					},
					{
						command: '/advisor dump',
						note: 'Copy the concise advisor review transcript to clipboard'
					}
				],
				whenToUse:
					'Recommended during high-stakes refactorings or long autonomous runs to maintain an independent safety and quality review.'
			}
		}
	},
	{
		id: 'tools',
		origin: 'omp',
		category: 'tools',
		icon: 'IconFileCog',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		text: {
			it: {
				title: 'Strumenti disponibili',
				summary:
					'Mostra l’elenco completo di tutti i tool, le estensioni e i device attivi e autorizzati nella sessione.',
				benefits: [
					'Offre un inventario trasparente delle capacità operative attive (bash, read, edit, LSP, MCP, ecc.).',
					'Consente di verificare subito se uno strumento atteso è bloccato dalle policy di sicurezza.'
				],
				examples: [
					{
						command: '/tools',
						note: 'Elenca tutti i tool a disposizione del modello per questa sessione'
					}
				],
				whenToUse:
					'Quando vuoi verificare quali permessi operativi ha l’agente o diagnosticare perché uno strumento sembra non rispondere.'
			},
			en: {
				title: 'Available tools',
				summary:
					'Displays the full inventory of active and authorized tools, extensions, and devices in the session.',
				benefits: [
					'Provides clear visibility into active agent capabilities (bash, read, edit, LSP, MCP, etc.).',
					'Helps diagnose whether an expected tool is missing or restricted by current approval policies.'
				],
				examples: [
					{
						command: '/tools',
						note: 'List all tools currently accessible to the assistant'
					}
				],
				whenToUse:
					'To inspect what actions the assistant is permitted to take or debug why a particular tool is unavailable.'
			}
		}
	},
	{
		id: 'mcp',
		origin: 'omp',
		category: 'tools',
		icon: 'IconPlug',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '<subcommand>',
		text: {
			it: {
				title: 'Server MCP',
				summary:
					'Gestisce i server Model Context Protocol (MCP) per connettere endpoint, API esterne e database.',
				benefits: [
					'Integra server MCP locali o remoti arricchendo la sessione con strumenti e risorse specializzate.',
					'Permette di testare, riautenticare o ricaricare i server a caldo senza riavviare l’applicazione.'
				],
				examples: [
					{
						command: '/mcp list',
						note: 'Elenca tutti i server MCP configurati e il relativo stato di connessione'
					},
					{
						command: '/mcp test github',
						note: 'Verifica la connessione e la risposta del server MCP specificato'
					},
					{
						command: '/mcp reauth github',
						note: 'Rinnova l’autenticazione OAuth del server MCP specificato e lo ricollega senza riavviare la sessione'
					},
					{
						command: '/mcp reload',
						note: 'Forza la ricarica a caldo dei tool da tutti i server MCP attivi'
					}
				],
				whenToUse:
					'Per collegare l’agente a database Postgres, sistemi Jira/GitHub, documentazioni interne o API proprietarie.'
			},
			en: {
				title: 'MCP servers',
				summary:
					'Manages Model Context Protocol (MCP) servers to integrate external tools, data, and endpoints.',
				benefits: [
					'Connects local and remote MCP servers, extending session capabilities with custom tools and resources.',
					'Enables testing, re-authenticating, and reloading servers on the fly without restarting.'
				],
				examples: [
					{
						command: '/mcp list',
						note: 'List all configured MCP servers and their connection state'
					},
					{
						command: '/mcp test github',
						note: 'Test communication and health of the specified MCP server'
					},
					{
						command: '/mcp reauth github',
						note: 'Renew OAuth authentication for the specified MCP server and reconnect it without restarting the session'
					},
					{
						command: '/mcp reload',
						note: 'Force reload runtime tools across all connected MCP servers'
					}
				],
				whenToUse:
					'Whenever you need to interface with external databases, issue trackers, documentation hubs, or bespoke APIs.'
			}
		}
	},
	{
		id: 'ssh',
		origin: 'omp',
		category: 'tools',
		icon: 'IconTerminal',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '<subcommand>',
		text: {
			it: {
				title: 'Connessioni SSH',
				summary:
					'Configura e gestisce gli host remoti accessibili tramite il protocollo ssh:// per modifiche e comandi remoti.',
				benefits: [
					'Consente all’agente di navigare, modificare file ed eseguire comandi su server remoti in modo trasparente.',
					'Memorizza configurazioni con porte, chiavi crittografiche e utenti a livello di progetto o utente.'
				],
				examples: [
					{
						command: '/ssh list',
						note: 'Elenca tutti gli host SSH configurati'
					},
					{
						command: '/ssh add staging --host 192.168.1.50 --user deploy',
						note: 'Registra un nuovo server SSH per l’accesso remoto'
					}
				],
				whenToUse:
					'Per compiti di deployment, verifica log su macchine di staging o interventi diretti su server remoti.'
			},
			en: {
				title: 'SSH connections',
				summary:
					'Configures and manages remote hosts accessible via ssh:// protocol for remote edits and commands.',
				benefits: [
					'Allows the assistant to inspect, edit files, and run commands on remote servers transparently.',
					'Saves reusable host connection definitions with keys and ports at project or user scope.'
				],
				examples: [
					{
						command: '/ssh list',
						note: 'List all configured SSH remote connections'
					},
					{
						command: '/ssh add staging --host 192.168.1.50 --user deploy',
						note: 'Register a new SSH remote target for remote execution'
					}
				],
				whenToUse:
					'When orchestrating remote staging environments, inspecting remote logs, or administering remote servers.'
			}
		}
	},
	{
		id: 'browser',
		origin: 'omp',
		category: 'tools',
		icon: 'IconGlobe',
		control: 'toggle',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[headless|visible]',
		text: {
			it: {
				title: 'Modalità browser web',
				summary:
					'Alterna l’esecuzione del browser integrato tra modalità nascosta (headless) e finestra visibile a schermo.',
				benefits: [
					'La modalità visibile permette di osservare in diretta la navigazione, i clic e le schermate compilate dall’agente.',
					'La modalità headless è rapida, silenziosa e non apre finestre che disturbano il lavoro a schermo.'
				],
				examples: [
					{
						command: '/browser visible',
						note: 'Rende visibile a schermo la finestra del browser'
					},
					{
						command: '/browser headless',
						note: 'Esegue l’automazione web in background senza finestre visibili'
					}
				],
				whenToUse:
					'Passa a visible quando vuoi effettuare il debug visivo di flussi web o verificare il layout CSS; usa headless per test veloci.'
			},
			en: {
				title: 'Browser mode',
				summary:
					'Toggles embedded browser execution between silent headless mode and visible desktop window.',
				benefits: [
					'Visible mode lets you watch live page navigation, interactions, and form fills in real time.',
					'Headless mode provides fast, non-intrusive automation without stealing desktop focus.'
				],
				examples: [
					{
						command: '/browser visible',
						note: 'Make browser window visible on your desktop'
					},
					{
						command: '/browser headless',
						note: 'Switch back to silent background headless browser execution'
					}
				],
				whenToUse:
					'Switch to visible when debugging user flows, visual rendering, or authentication; use headless for background checks.'
			}
		}
	},
	{
		id: 'todo',
		origin: 'omp',
		category: 'tools',
		icon: 'IconListTodo',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '<subcommand>',
		text: {
			it: {
				title: 'Gestione Todo',
				summary:
					'Visualizza, modifica, espande ed esporta l’elenco dei compiti e delle fasi operative della sessione.',
				benefits: [
					'Mantiene visibile lo stato di avanzamento per evitare deviazioni su compiti multi-fase complessi.',
					'Supporta l’editing in Markdown, l’esportazione nel file TODO.md del progetto e la sincronizzazione negli appunti.',
					'Si integra perfettamente con il gating di esecuzione del prewalk.'
				],
				examples: [
					{
						command: '/todo expand',
						note: 'Espande tutti i compiti e le fasi nel pannello visibile'
					},
					{
						command: '/todo copy',
						note: 'Copia la checklist dei todo in formato Markdown negli appunti'
					},
					{
						command: '/todo export',
						note: 'Esporta l’elenco attuale in un file TODO.md nel progetto'
					}
				],
				whenToUse:
					'Per strutturare grandi implementazioni a tappe, monitorare i progressi o sincronizzare le checklist col team.'
			},
			en: {
				title: 'Todo management',
				summary:
					'Inspects, edits, expands, and exports session task checklists and operational phases.',
				benefits: [
					'Structures multi-step work so the assistant tracks milestones without drifting.',
					'Supports round-trip Markdown editing, clipboard synchronization, and export to TODO.md.',
					'Coordinates seamlessly with the prewalk execution gating loop.'
				],
				examples: [
					{
						command: '/todo expand',
						note: 'Expand all phases and tasks in the visible HUD panel'
					},
					{
						command: '/todo copy',
						note: 'Copy current todo checklist as Markdown to clipboard'
					},
					{
						command: '/todo export',
						note: 'Write the active checklist into a project TODO.md file'
					}
				],
				whenToUse:
					'To organize multi-turn implementations, track step-by-step progress, or export task checklists to documentation.'
			}
		}
	},
	{
		id: 'tan',
		origin: 'omp',
		category: 'tools',
		icon: 'IconSubagents',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '<lavoro>',
		text: {
			it: {
				title: 'Lavoro parallelo',
				summary:
					'Avvia in background una copia dell’agente che conosce già la chat e può modificare i file, senza fermare il lavoro in corso.',
				benefits: [
					'Parte anche mentre l’agente lavora; la risposta arriva in chat quando ha finito.',
					'Lo Stop della chat non lo ferma: si ferma dal riquadro dei subagenti.',
					'Usa gli stessi file della chat e ne rilegge tutta la conversazione: per modifiche grandi conviene un nuovo ramo.'
				],
				examples: [
					{
						command: '/tan scrivi il test per questa funzione',
						note: 'La copia scrive il test mentre la chat continua'
					},
					{
						command: '/tan scopri perché il test delle date fallisce a volte',
						note: 'Indaga a parte su un problema emerso durante il lavoro'
					}
				],
				whenToUse:
					'Quando ti viene in mente un lavoro collegato e non vuoi interrompere l’agente. Non parte in modalità Piano.'
			},
			en: {
				title: 'Parallel work',
				summary:
					'Starts a background copy of the agent that already knows the chat and can edit files, without stopping the current work.',
				benefits: [
					'Starts even while the agent is working; the answer arrives in the chat when it is done.',
					'The chat’s Stop does not stop it: stop it from the subagents panel.',
					'It uses the same files as the chat and rereads the whole conversation: for large changes a new branch is better.'
				],
				examples: [
					{
						command: '/tan write the test for this function',
						note: 'The copy writes the test while the chat goes on'
					},
					{
						command: '/tan find out why the date test sometimes fails',
						note: 'Looks separately into a problem found along the way'
					}
				],
				whenToUse:
					'When a related job comes to mind and you do not want to interrupt the agent. It does not start in Plan mode.'
			}
		}
	},
	{
		id: 'jobs',
		origin: 'omp',
		category: 'tools',
		icon: 'IconQueue',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[full]',
		text: {
			it: {
				title: 'Processi in background (Jobs)',
				summary:
					'Mostra lo stato dei comandi bash asincroni e dei job eseguiti in background nella sessione.',
				benefits: [
					'Elenca PID, comando, durata e stato di completamento di ogni processo in esecuzione.',
					'Verifica con certezza se build lunghe, test runner o watcher sono ancora attivi o hanno terminato.'
				],
				examples: [
					{
						command: '/jobs',
						note: 'Mostra i processi asincroni attualmente attivi'
					},
					{
						command: '/jobs full',
						note: 'Visualizza le righe di comando complete senza troncamenti'
					}
				],
				whenToUse:
					'Quando lanci compilazioni prolungate o server di test e vuoi verificarne l’avanzamento senza bloccare la chat.'
			},
			en: {
				title: 'Background jobs',
				summary:
					'Displays the status of asynchronous bash commands and background tasks in this session.',
				benefits: [
					'Lists PID, command line, running time, and state for every active background task.',
					'Verifies whether long builds, test runners, or file watchers are still executing or completed.'
				],
				examples: [
					{
						command: '/jobs',
						note: 'List currently running background jobs'
					},
					{
						command: '/jobs full',
						note: 'Show complete unclipped command lines for all background jobs'
					}
				],
				whenToUse:
					'When running long-lived builds or test servers in the background and monitoring progress without blocking chat.'
			}
		}
	},
	{
		id: 'trace',
		origin: 'omp',
		category: 'tools',
		icon: 'IconNetwork',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		text: {
			it: {
				title: 'Traccia sessione (Trace)',
				summary:
					'Apre la traccia dettagliata delle chiamate, dei turni e dei tempi di risposta nella dashboard delle statistiche.',
				benefits: [
					'Ispeziona visivamente la timeline di ciascun turno, distinguendo latenza del modello, thinking e chiamate ai tool.',
					'Identifica colli di bottiglia e consumi anomali di token lungo la conversazione.'
				],
				examples: [
					{
						command: '/trace',
						note: 'Apre la vista di tracciamento per la sessione corrente'
					}
				],
				whenToUse:
					'Per diagnosticare risposte lente, analizzare le prestazioni dei provider o profilare l’impatto dei subagenti.'
			},
			en: {
				title: 'Session trace',
				summary:
					'Opens this session’s execution trace and performance metrics in the stats dashboard.',
				benefits: [
					'Visually inspects turn timelines, distinguishing model latency, thinking phases, and tool calls.',
					'Highlights performance bottlenecks and unexpected token expenditures across turns.'
				],
				examples: [
					{
						command: '/trace',
						note: 'Open the detailed trace visualization for this session'
					}
				],
				whenToUse:
					'To diagnose slow turns, analyze provider round-trip latencies, or profile multi-agent coordination overhead.'
			}
		}
	},
	{
		id: 'dump',
		origin: 'omp',
		category: 'tools',
		icon: 'IconDownload',
		control: 'action',
		supported: [
			{ zone: 'statusLine', form: 'chip' },
			{ zone: 'statusLine', form: 'icon' }
		],
		defaultPlacement: null,
		argsHint: '[all]',
		text: {
			it: {
				title: 'Dump transcript e log',
				summary:
					'Esporta l’intero transcript della sessione in formato testo con i percorsi dei payload JSON delle richieste LLM.',
				benefits: [
					'Fornisce un tracciato trasparente e completo di ogni prompt inviato e di ogni risposta generata.',
					'Con l’opzione all crea un archivio ZIP contenente il transcript principale e i log di tutti i subagenti.'
				],
				examples: [
					{
						command: '/dump',
						note: 'Restituisce il transcript completo della sessione come testo piano'
					},
					{
						command: '/dump all',
						note: 'Genera uno zip con transcript principale, JSON delle chiamate LLM e log dei subagenti'
					}
				],
				whenToUse:
					'Per archiviare una sessione, condividere report tecnici approfonditi o esaminare le richieste grezze inviate alle API.'
			},
			en: {
				title: 'Transcript and request dump',
				summary:
					'Exports the full session transcript as plain text, including LLM request JSON paths.',
				benefits: [
					'Provides an exhaustive, transparent audit log of every submitted prompt and received response.',
					'With "all", packages a comprehensive ZIP archive containing primary transcript and subagent logs.'
				],
				examples: [
					{
						command: '/dump',
						note: 'Return the complete session transcript as plain text'
					},
					{
						command: '/dump all',
						note: 'Create a ZIP bundle with main transcript, LLM request JSON, and subagent logs'
					}
				],
				whenToUse:
					'For archiving sessions, sharing in-depth bug reports, or inspecting raw API payloads sent to model providers.'
			}
		}
	}
];
