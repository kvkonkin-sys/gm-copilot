# Intent-to-Spec для GigaCode — справочник навыка

- Версия: **v1.9**. Здесь — разделы, которые навык `intent-to-spec` читает в работе; номера разделов — как в полной
  спецификации, поэтому нумерация идёт с пропусками.
- Спецификация — форма постановки задачи: команде разработки — пакетом в репозитории и деревом задач в трекере,
  людям — постановкой с результатом, ответственным, сроком и признаком готовности.

### 5.7 Functional Requirements

#### Ядро 

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-001 | Skill должен принимать на вход свободный intent на русском языке. | Must | Вход может быть коротким, неполным или solution-biased. |
| FR-002 | Skill должен проводить пользователя через короткий discovery-сценарий с обязательным покрытием: цель, сегмент, проблема, ограничения, метрики успеха, риски. | Must | Структурированный flow, а не свободный чат. |
| FR-003 | Skill должен выявлять solution bias и предлагать переформулировку в problem-oriented гипотезу. | Must | Снижает преждевременную фиксацию реализации. |
| FR-004 | Skill должен оценивать качество гипотезы по критериям полноты, непротиворечивости и проверяемости. | Must | Нужен score / verdict / missing fields. |
| FR-005 | Skill должен формировать спецификацию в нативной структуре подтверждённого SDD framework; при `none + OpenSpec selected` — в canonical OpenSpec layout. | Must | Определяется `sdd_profile`. |
| FR-006 | Для brownfield-кейсов skill должен поддерживать delta-specs с блоками `## ADDED / MODIFIED / REMOVED Requirements`. | Must | Формат заголовков приведён к канону OpenSpec. |
| FR-007 | При структурных ошибках delta-spec skill должен выдавать явную ошибку валидации и предлагать автофикс. | Must | Никаких silent failures. |
| FR-008 | Skill должен формулировать требования в EARS-подобной грамматике, оформленной как `### Requirement:` с `#### Scenario:` (GIVEN/WHEN/THEN). | Must | Совмещение EARS и канона OpenSpec. |
| FR-009 | Skill должен присваивать уникальные IDs требованиям и обеспечивать трассируемость этих IDs в задачах и тестовых артефактах. | Must | FR-001 → TASK-* → JIRA-* → test_FR_001_*. |
| FR-010 | Skill должен выполнять review checklist gate перед выпуском spec. | Must | Gate блокирует переход при [NEEDS CLARIFICATION] и leakage технической реализации в «что». |
| FR-011 | Skill должен явно отмечать open questions, assumptions, dependencies и risks. | Must | Не скрывать пробелы. |
| FR-012 | Skill должен подмешивать project context из нативных носителей выбранного framework (config/constitution/steering/AGENTS/custom). | Must | Источники перечислены в `sdd_profile`. |
| FR-013 | Skill должен поддерживать доменные профили для 1С, Битрикс и корпоративных систем. | Should | Лучше как подключаемые context packs. |
| FR-014 | Skill должен выдавать результат в Markdown и JSON. | Must | JSON нужен для UI и dashboard. |
| FR-018 | Skill должен генерировать release notes на основе spec для пользователей. | Should | Нужны режимы internal / external. |
| FR-020 | Skill должен подсвечивать риски влияния на смежные системы по данным человека и базы знаний. | Should | С указанием confidence level и источника. |
| FR-021 | Skill должен выдавать next-step recommendation: refine spec / architecture sketch / task breakdown / implementation handoff. | Must | Для контролируемого workflow. |

#### Git handoff

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-022 | Skill должен уметь передавать утверждённый change-пакет в Git-репозиторий продукта. | Must | Commit / branch / MR / PR flow. |
| FR-023 (заменён) | Skill должен сохранять артефакты в layout выбранного `sdd_profile`; OpenSpec path применяется только для profile `openspec`. | Must | Нативный framework важнее универсального layout. |
| FR-024 | Skill должен поддерживать создание отдельной ветки для нового change-пакета. | Should | Для review и контроля изменений. |
| FR-025 | Skill должен уметь создавать commit message и описание merge request на основе proposal.md. | Should | Для product/development handoff. |
| FR-026 | Skill должен уметь связывать Epic в трекере с Git-артефактом спецификации через ссылку на commit / branch / MR / PR. | Should | В описании тикета или custom field. |

#### OpenSpec-структура

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-027 | При отсутствии SDD и явном выборе OpenSpec skill должен scaffold `openspec/`; при existing framework scaffold выполняется только его нативным способом и после подтверждения. | Must | Detector phase read-only. |
| FR-028 | Artifact Compiler должен формировать framework-native пакет; для OpenSpec — `proposal.md`, delta `specs/`, optional `design.md`, `tasks.md`; для иных profiles — их native artifacts. | Must | Mapping preview обязателен. |
| FR-029 | Skill должен запускать validators из `sdd_profile`; OpenSpec strict/fallback rules нельзя применять к чужому framework как обязательные. | Must | Общий semantic gate выполняется дополнительно. |
| FR-030 | Skill должен поддерживать операцию archive: перенос завершённого change в `changes/archive/YYYY-MM-DD-<change-id>/` с применением дельт к `specs/`. | Should | Завершение жизненного цикла change. |
| FR-031 | Skill должен читать/писать context только в носитель из `sdd_profile`: OpenSpec config, Spec Kit constitution, Kiro steering или custom path; расширения маркируются. | Must | Не создавать параллельный context file без approval. |

#### Декомпозиция

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-032 | Skill должен строить Epic → Story/Task из утверждённого framework-native task artifact, найденного через artifact map, а не из сырого intent. | Must | Для OpenSpec обычно tasks.md. |
| FR-033 | Skill должен применять типизацию узлов: Story — пользовательски наблюдаемый срез ценности; Task — технический enabler. Механическое правило «1 FR = 1 Story» запрещено. | Must | Семантическая, а не механическая декомпозиция. |
| FR-034 | Дерево ограничено: глубина ≤ 2 (Epic → Story → Task/Sub-task), ≤ 20 листовых задач, ≤ 5 листовых задач на Story. | Must | Против неуправляемых деревьев; превышение — предупреждение и предложение разбить change. |
| FR-035 | Skill должен выполнять Coverage Gate: каждое Must-требование покрыто ≥ 1 задачей; непокрытые Must блокируют переход к созданию тикетов. | Must | Override возможен только явным решением пользователя с указанием причины (логируется). |
| FR-036 | Skill должен показывать tree-preview с возможностью редактирования: переименовать / удалить / объединить / добавить узлы, изменить тип узла. | Must | До подтверждения. |
| FR-037 | Skill должен получать единое **batch-подтверждение** отредактированного дерева (approve tree / edit / cancel) до создания любых тикетов. | Must | Изменение гранулярности v0.3: подтверждение на дерево, не на каждый тикет. |
| FR-038 | Подтверждение привязывается к канонической сериализации дерева (hash) с ограниченным сроком действия (TTL); любое изменение дерева или спецификации после approve инвалидирует подтверждение. | Must | TOCTOU-защита. |
| FR-039 | Skill должен сохранять декомпозицию в `decomposition.json` (узлы, типы, связи FR → задача, статусы создания, ключи тикетов) и проверять отсутствие циклических зависимостей. | Must | Машиночитаемый носитель traceability. |
| FR-040 | При изменении спецификации после построения декомпозиции skill должен помечать декомпозицию как stale и требовать пересборки/переподтверждения. | Must | Инвалидация цепочки downstream-артефактов. |

#### Tracker handoff: Jira

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-015 | Skill должен уметь создавать тикет типа Epic в Jira на основе утверждённой спецификации. | Must | Epic — тип по умолчанию; иной тип — только явным выбором пользователя. |
| FR-015a | Skill должен создавать дочерние Story/Task под Epic согласно утверждённому дереву декомпозиции, последовательно (Epic → дети), без bulk-endpoint. | Must | Порядок создания фиксирован; каждый созданный узел — checkpoint. |
| FR-015b | Механизм связи Story → Epic задаётся профилем: `epic_link_strategy: parent`(Cloud v3) \| `epic_link_customfield` (Server/DC v2: create → update Epic Link, 2 вызова на Story). | Must | Cloud и Server/DC связывают Story с Epic по-разному. |
| FR-016 | Если задачи ведутся не в Jira (другой трекер, CRM, таблица) или трекера нет, skill выдаёт постановку из утверждённого дерева: документ для людей и файл импорта CSV; в такие системы skill не пишет, файл загружает человек. | Must | Выход собирает код (`specgate.py export`), только при действующем подтверждении дерева. |
| FR-017 | Skill должен прикреплять к созданному Epic файл ТЗ (MD/PDF/DOCX) **отдельным вызовом attachment API** после создания тикета. | Must | Двухфазная схема; формат выбирается пользователем. |
| FR-017a | Preview перед созданием: целевая система, дерево сущностей, заголовки, ключевые поля, имя вложения, проект/очередь. | Must | Обязателен независимо от approval gate. |
| FR-017b | Явное подтверждение пользователя (batch-approval дерева, FR-037–038) перед созданием тикетов. | Must | Блокирующий шаг; без подтверждения — dry-run / отмена. |
| FR-017c | Dry-run режим: полный payload всех запросов (create + attach + link) без реальных вызовов API. | Must | Повышен с Should: обязателен для первого запуска в контуре. |
| FR-017d | Единый конфигурируемый field-mapping профиль на систему, включающий: `api_version` (v2/v3), `epic_link_strategy`, тип сущности, проект/очередь, приоритет, компонент, assignee, labels, custom fields. | Must | YAML/JSON конфиг, версионируется отдельно от кода. |
| FR-017e | При отсутствии обязательного поля в профиле skill запрашивает его у пользователя до создания тикета. | Must | Профилактика ошибок в трекере. |
| FR-017f | Логирование каждой операции: успех/ошибка, ID тикета, ссылка, timestamp, кто подтвердил, hash подтверждённого дерева. | Must | Auditability. |
| FR-041 | Skill должен в runtime резолвить ID кастомных полей (Epic Name, Epic Link и др.) через `createmeta` / `GET /field` c кэшированием на сессию; хардкод `customfield_*` запрещён. | Must | Инстанс-зависимость полей. |
| FR-042 | Duplicate-check перед созданием: JQL-поиск по маркеру `spec-<change-id>` через `/rest/api/3/search/jql` (Cloud) или `/rest/api/2/search` (Server/DC); найденные дубли показываются пользователю с выбором: связать / создать заново / отменить. | Must | Endpoint зависит от `api_version`; legacy Cloud-endpoint удалён. |
| FR-043 | Идемпотентность: каждый создаваемый тикет получает маркер `spec-<change-id>` (label и/или issue property); повторный запуск создаёт только недостающие узлы дерева. | Must | Resume по `decomposition.json`. |
| FR-044 | При частичном сбое (например, Epic создан, attach упал) skill фиксирует состояние (checkpoint, напр. `EPIC_CREATED_ATTACHMENT_FAILED`), не удаляет созданное и предлагает resume только недостающих шагов. | Must | Saga без авто-компенсации; при неоднозначном timeout — сначала reconcile (поиск по маркеру), потом retry. |
| FR-045 | При ошибке вложения из-за размера (HTTP 413) skill предлагает fallback: вложить MD вместо PDF/DOCX или добавить ссылку на Git-артефакт. | Should | Обработка лимитов вложений. |
| FR-046 | После создания тикетов skill записывает ключи тикетов обратно в tasks.md и `decomposition.json` (FR → задача → JIRA-ключ). | Must | Замыкание traceability. |
| FR-047 | Pre-flight проверка перед созданием: доступность API, права учётки, наличие Epic Link field на Create screen целевого проекта (для Server/DC), валидность профиля. | Must | Частый скрытый блокер: поля нет на экране создания. |

#### Secrets hygiene

| ID | Requirement | Priority | Notes |
|---|---|---|---|
| FR-048 | Все учётные данные (Jira, Git) читаются исключительно из переменных окружения / secret store; в теле скилла, конфигах и логах — только плейсхолдеры. | Must | Пример: `JIRA_USER`, `JIRA_TOKEN` — значения не хранятся в файлах скилла. |
| FR-049 | Release gate скилла включает линтер секретов: обнаружение паролей/токенов в теле скилла, шаблонах и field-mapping профилях блокирует релиз. | Must | Пароль в файле навыка — самая частая утечка. |
| FR-050 | Skill никогда не выводит значения секретов в preview, логи, dry-run payload и сообщения об ошибках. | Must | В dry-run место авторизации — маскированный плейсхолдер. |

### 5.8 User Flow / Key Scenarios

#### Scenario 1: Unified intent elaboration → framework-native approved draft spec

##### Phase A — Resolve source and SDD framework
1. Принять hypothesis, raw intent или Intent Brief; выбрать ровно один source intent.
2. В read-only режиме просканировать repository root и доступный context на SDD markers, config, templates, commands и существующие feature/change artifacts.
3. Сформировать `candidate_profiles` с evidence/confidence. Не запускать init, scaffold или write.
4. Если найден один уверенный framework — показать его profile и спросить короткое подтверждение. Если найдено несколько, evidence слабый или repo недоступен — спросить пользователя, какой framework активен и где его root/templates.
5. Если framework не найден — предложить: `1 — OpenSpec (recommended) · 2 — указать другой framework/path · 3 — описать custom schema · 4 — preview-only без scaffold`.
6. Зафиксировать `sdd_profile`; framework confirmation не считается write confirmation.

##### Phase B — Choose elaboration mode
7. Оценить cross-functional impact, количество неизвестных решений и доступность perspectives; предложить `individual discovery` или `Mob Elaboration`. Пользователь/Owner выбирает режим.
8. Оба режима используют общий semantic model: source, users/problem, outcome/success, evidence/assumptions, scenarios/rules, scope/non-goals, constraints/quality attributes, dependencies/contracts, risks/open questions, decisions и next step.
9. **Individual branch:** задать до 10 целевых discovery-вопросов, устранить solution bias, показать draft и получить human confirmation.
10. **Mob branch:** проверить Owner/Facilitator/Driver/Decision Owners/Required Perspectives; подготовить pre-work; провести восемь раундов; вести Decision Board, dissent и protect/reopen. Без общего синхронного артефакта использовать название `structured_clarification`.

##### Phase C — Common exit and 0/1/N
11. Выполнить общий gate: WHY, WHAT, observable success, scenarios, BOUNDARIES, KEY DECISIONS, DEPENDENCIES, 0/1/N, NEXT STEP.
12. Только человек принимает `0 / 1 / N`: `0` — research/experiment/spike/defer/drop; `1` — один coherent Change; `N` — split с owners и sibling links.
13. Зафиксировать AI readiness recommendation и отдельный human verdict: `READY_FOR_SPEC / NEEDS_RESEARCH / BLOCKED / SPLIT`.

##### Phase D — Compile in selected framework
14. Для `1/N + READY_FOR_SPEC` построить Semantic Artifact Contract и mapping preview в native artifacts выбранного profile.
15. Прочитать native templates/instructions и показать exact paths + semantic preview. Не подменять native naming универсальными именами.
16. Отдельно запросить write confirmation. После него создать только артефакты текущего lifecycle stage.
17. Запустить framework-native validators и общий semantic quality gate. Ошибки чужого framework не маскировать OpenSpec-валидатором.
18. Вернуть artifact links, validation verdict, unresolved items и один native next command/action; следующий этап автоматически не запускать.

#### Scenario 2: Brownfield delta-spec
1. Пользователь указывает, что изменение касается существующей системы.
2. Skill запрашивает текущий контекст: продукт, модуль, ограничения, затрагиваемые компоненты.
3. Skill формирует дельты `## ADDED / MODIFIED / REMOVED Requirements` в `changes/<change-id>/specs/`.
4. Валидатор проверяет структуру дельт (включая наличие Scenario на каждый Requirement).
5. При ошибке skill показывает явную ошибку и предлагает автофикс.
6. После исправления формируется итоговый change-пакет и traceability map.

#### Scenario 3: Handoff to Git
1. После статуса Ready пользователь выбирает целевой Git-репозиторий продукта.
2. Skill выполняет scaffold `openspec/`, если структура отсутствует (FR-027).
3. Skill размещает change-пакет по каноническим путям (FR-023).
4. Skill создаёт branch, коммитит артефакты, создаёт MR/PR или его draft.
5. Skill возвращает пользователю ссылки на branch, commit и MR/PR.

#### Scenario 5: Декомпозиция с coverage gate и batch-approval
1. После статуса Ready (и, как правило, после Git handoff) пользователь запускает декомпозицию.
2. Skill строит дерево Epic → Story/Task из tasks.md с типизацией узлов (FR-032–033) и лимитами (FR-034).
3. Skill выполняет Coverage Gate: каждое Must-требование покрыто ≥ 1 задачей; непокрытые — блокер с предложением добавить задачи (FR-035).
4. Skill показывает tree-preview; пользователь редактирует узлы (FR-036).
5. Skill фиксирует hash отредактированного дерева и запрашивает batch-approval (FR-037–038).
6. Approve → дерево сохраняется в `decomposition.json` со статусом approved; переход к Scenario 6.
7. Любое изменение спецификации после approve помечает декомпозицию stale (FR-040).

#### Scenario 6: Handoff to Jira
1. Пользователь называет, где ведутся задачи: Jira — этот сценарий; другой трекер, CRM, таблица или «нигде» — постановка документом и файлом импорта (FR-016), шаги 2–10 не выполняются.
2. Skill загружает field-mapping профиль (включая `api_version`, `epic_link_strategy`), выполняет pre-flight (FR-047) и runtime-резолв кастомных полей (FR-041).
3. Skill выполняет duplicate-check по маркеру `spec-<change-id>` (FR-042); найденные дубли — на решение пользователя.
4. Skill проверяет обязательные поля профиля; пробелы дозапрашиваются (FR-017e).
5. Skill генерирует файл ТЗ (MD/PDF/DOCX) из spec (FR-017).
6. Skill показывает preview дерева тикетов (FR-017a) — если batch-approval дерева ещё действителен (hash/TTL), повторное подтверждение не требуется; иначе — новое подтверждение.
7. Создание последовательно: Epic (create) → attach файла (второй вызов) → дочерние Story/Task по `epic_link_strategy`; затем ссылка на Git-артефакт. Каждый шаг — checkpoint в `decomposition.json` (FR-015a, FR-044).
8. Обязательные поля проекта (например, Epic Name) и их допустимые значения определяются по createmeta и подтверждаются человеком (FR-041).
9. Ошибки: точная причина + предложение resume (только недостающие шаги) или dry-run экспорт payload; auto-rollback не выполняется.
10. Skill записывает ключи тикетов в tasks.md и `decomposition.json` (FR-046), логирует операции (FR-017f) и возвращает ссылки.

### 5.10 Детальные спецификации контуров

#### 5.10-0 SDD Framework Resolver и Artifact Router

##### Detection order
1. Получить repository root; если его нет — запросить путь или перейти к user-declared profile.
2. Прочитать верхнеуровневые инструкции (`AGENTS.md`, `CLAUDE.md`, README, workspace rules), но не считать их сами по себе доказательством SDD.
3. Найти marker sets, native config/templates и существующие artifacts.
4. Если доступен CLI, выполнять только read-only version/status/list/validate-help команды; init/update/migrate запрещены.
5. Сопоставить candidates, conflicts и confidence; показать пользователю до выбора.

##### Known profiles

| Profile | Strong markers | Typical native artifacts | Native lifecycle |
|---|---|---|---|
| `openspec` | `openspec/config.yaml`, `openspec/specs/`, `openspec/changes/`, OpenSpec CLI/status | `proposal.md`, `specs/**/spec.md`, optional `design.md`, `tasks.md` | explore/propose → specs/design/tasks → apply → archive |
| `spec-kit` | `.specify/`, constitution/templates/scripts, `specs/<feature>/` | `spec.md`, `plan.md`, `tasks.md`, optional research/data-model/contracts/checklists | constitution → specify/clarify → plan → tasks/analyze → implement/converge |
| `kiro` | `.kiro/specs/`, `.kiro/steering/`, existing spec folders | `requirements.md` or `bugfix.md`, `design.md`, `tasks.md` | requirements/design (или design-first) → tasks → implementation |
| `custom` | Пользовательский config/root/templates/commands | Определяются profile | Определяется profile |
| `none` | Нет согласованного marker set; user подтверждает отсутствие | Нет | Предложить OpenSpec либо иной выбор |

Marker names могут меняться между версиями. Фактические config/templates/CLI output в репозитории важнее таблицы.

##### Confidence and conflict
- `confirmed`: framework явно подтверждён пользователем и согласуется с repository evidence.
- `detected`: сильный согласованный marker set, но пользователь ещё не подтвердил.
- `ambiguous`: несколько активных candidates либо markers конфликтуют.
- `absent`: scan выполнен и пользователь подтвердил отсутствие.
- `unverified`: repository недоступен или evidence недостаточно.

При `ambiguous/unverified` спроси максимум три вещи: (1) какой framework является активным source of truth для этого change; (2) где root/templates; (3) какая команда/проверка определяет валидность. Не записывай файлы до ответа.

##### Selection policy
1. Explicit human confirmation for this change.
2. Existing active repository framework with coherent config/templates/artifacts.
3. User-supplied custom profile/schema.
4. OpenSpec recommended default только при `none`.

Никогда не выбирай framework только потому, что skill лучше знает OpenSpec. Если пользователь хочет заменить existing framework, оформи это как отдельное migration decision вне текущего intent-to-spec run.

##### Profile schema

```yaml
sdd_profile:
  framework: openspec | spec-kit | kiro | custom | none
  version_or_variant: unknown
  confidence: confirmed | detected | ambiguous | absent | unverified
  evidence:
    - type: directory | config | template | cli | user_statement
      path_or_value: <value>
  root: <path|null>
  context_sources: []
  artifacts:
    intent_source: <path/pattern>
    requirements: <path/pattern>
    plan_or_design: <path/pattern|null>
    tasks: <path/pattern|null>
    decisions: <path/pattern|null>
    traceability: <path/pattern|null>
  lifecycle: []
  read_commands: []
  write_commands: []
  validators: []
  source_of_truth: <artifact/rule>
  confirmed_by: <human|null>
  confirmed_at: <timestamp|null>
```

Unknown values remain `null/unknown`; skill does not invent them.

##### Semantic Artifact Contract
Framework adapters map these meanings, not filenames:

| Semantic element | Required before spec | Typical destination |
|---|---|---|
| Source intent and provenance | Yes | spec/proposal/requirements metadata |
| Problem, users, outcome | Yes | requirements/spec/proposal |
| Scope and non-goals | Yes | requirements/spec/proposal |
| Observable success and acceptance | Yes | requirements/scenarios/acceptance criteria |
| Constraints and quality attributes | Yes | requirements or plan/design according to framework |
| Decisions, rationale, dissent, reopen triggers | For Mob/key choices | decision register/ADR/extension approved by user |
| Dependencies/contracts | Yes when applicable | spec and/or plan/design |
| Tasks and implementation order | No, downstream stage | native task artifact |
| Traceability | Yes as mapping capability | IDs/links/native metadata or approved sidecar |

Если native framework не имеет отдельного поля, сначала используй его extension mechanism. Sidecar создаётся только после preview; нельзя ломать parser/schema.

##### Mapping examples
- OpenSpec: intent/outcome → `proposal.md`; behavior → delta `specs/`; technical choices → `design.md`; work → `tasks.md`.
- Spec Kit: behavior/outcome → feature `spec.md`; technical choices → `plan.md` и supporting docs; work → `tasks.md`; principles → constitution.
- Kiro: behavior → `requirements.md`/`bugfix.md`; architecture → `design.md`; work → `tasks.md`; context → steering.
- Custom: mapping утверждается пользователем по native templates до preview.

#### 5.10a OpenSpec: структура папок и артефакты
Целевой layout в репозитории продукта:

```
openspec/
├── project.md            # контекст проекта (и/или config.yaml — по конфигурации, FR-031)
├── specs/                # source of truth: как система работает СЕЙЧАС
│   └── <capability>/
│       └── spec.md
└── changes/              # активные изменения: что мы МЕНЯЕМ
    ├── <change-id>/      # kebab-case: add-…, update-…, remove-…
    │   ├── proposal.md   # Why / What Changes / Impact
    │   ├── design.md     # для архитектурно значимых изменений
    │   ├── tasks.md      # чек-лист реализации (источник декомпозиции)
    │   └── specs/
    │       └── <capability>/
    │           └── spec.md   # дельты: ## ADDED|MODIFIED|REMOVED Requirements
    └── archive/
        └── YYYY-MM-DD-<change-id>/
```

Правила:
- Дельты: `## ADDED Requirements` / `## MODIFIED Requirements` / `## REMOVED Requirements`; внутри — `### Requirement: <название>` и минимум один `#### Scenario:` (GIVEN/WHEN/THEN) на требование.
- Маппинг артефактов skill → OpenSpec: Business Goal + Problem Statement → proposal.md; архитектурный скетч → design.md; task breakdown → tasks.md; EARS-требования → Requirement/Scenario-дельты.
- Валидация: `openspec validate <change-id> --strict` при наличии CLI; иначе встроенный fallback-валидатор того же подмножества правил (FR-029).
- Любые GigaCode-расширения формата (доп. поля, метаданные трекеров) помечаются как расширения и не ломают совместимость с upstream-инструментами; при необходимости оформляются штатным механизмом кастомных схем OpenSpec ([customization](https://github.com/Fission-AI/OpenSpec/blob/main/docs/customization.md)).
- Важно: upstream OpenSpec не знает про Epic и трекеры — вся логика «spec → трекер» является расширением данного skill и документируется отдельно.

#### 5.10b Декомпозиция: правила построения дерева
- Источник — утверждённый tasks.md (группы → Story, пункты → Task); сырой intent источником не является.
- Типизация: Story — наблюдаемый пользователем срез ценности; Task — технический enabler (миграция, конфигурация, рефакторинг). Правило «1 FR = 1 Story» запрещено (FR-033).
- Лимиты: глубина ≤ 2; ≤ 20 листовых задач; ≤ 5 листовых задач на Story (FR-034).
- Coverage Gate: матрица Must-FR × задачи; непокрытые Must — блокер; override только явным решением пользователя с причиной, фиксируемой в логе (FR-035).
- `decomposition.json`: узлы, типы, связи FR → задача, hash дерева, статусы (`pending / created / failed / skipped`), ключи тикетов; проверка отсутствия циклов (FR-039).
- Жизненный цикл: DRAFT → COVERAGE_CHECKED → APPROVED (hash + TTL) → SYNCING → SYNCED; изменение spec на любом этапе → stale (FR-040).

#### 5.10c Jira-адаптер
Порядок работы:
1. Параметры из запроса → дозапрос недостающих обязательных полей у пользователя.
2. Payload формируется во **временном JSON-файле**, вызов — `curl -d @file.json` (не inline), файл удаляется после вызова.
3. Карта статус-кодов → понятные действия пользователя.
4. Секреты — только из переменных окружения (`JIRA_USER`, `JIRA_TOKEN`), значения никогда не логируются и не выводятся.

Схема вызовов (Jira):

```
0. Pre-flight: GET /rest/api/{v}/myself (auth), createmeta (поля/типы/экраны), duplicate-check JQL
1. POST /rest/api/{v}/issue                      → создать Epic (checkpoint: EPIC_CREATED)
2. POST /rest/api/{v}/issue/{key}/attachments    → вложить файл ТЗ
   заголовки: X-Atlassian-Token: no-check; multipart-поле строго `file`
   (checkpoint: ATTACHED | EPIC_CREATED_ATTACHMENT_FAILED)
3. Для каждого узла дерева (последовательно):
   - epic_link_strategy = parent (Cloud v3): POST /issue c полем parent
   - epic_link_strategy = epic_link_customfield (Server/DC v2):
     POST /issue → PUT /issue/{key} c Epic Link customfield (2 вызова на Story)
   (checkpoint на каждый узел)
4. PUT ссылки на Git-артефакт (description или custom field)
5. Обратная запись ключей в tasks.md + decomposition.json
```

Карта статус-кодов (минимум):
- `201` → создано, зафиксировать ключ и ссылку;
- `400` → ошибка полей/формата (включая ADF vs plain string — проверить `api_version`); показать точную причину;
- `401/403` → аутентификация/права; проверить env-переменные и права сервисной учётки;
- `404` при update Epic Link → проверить наличие Epic Link field на Create/Edit screen проекта (FR-047);
- `410` на `/search` → инстанс Cloud, переключить duplicate-check на `/search/jql`;
- `413` при attach → fallback: MD вместо PDF/DOCX или ссылка на Git (FR-045);
- timeout/5xx → reconcile (поиск по маркеру `spec-<change-id>`), затем retry только недостающих шагов.

Шаблон payload (значения — только плейсхолдеры, секреты из env; номера `customfield_*` — из createmeta, не из примера):

```json
{
"fields": {
"project": {
"key": "<ключ проекта>"
},
"summary": "<название Epic>",
"description": "<что и зачем — из proposal>",
"issuetype": {
"name": "Epic"
},
"<customfield Epic Name из createmeta>": "<название Epic>"
}
}
```

#### 5.10d Secrets hygiene
- Нашли пароль или токен в файле навыка, профиля или пакета — сменить его у владельца системы, заменить в файле на имя переменной окружения, проверить историю репозитория.
- Правила: секреты только в env/secret store; `.env` — вне Git (`.gitignore`); в теле скилла, шаблонах, профилях и документации — только имена переменных; линтер секретов в release gate (FR-048–050).

#### 5.10f Unified Elaboration Engine и Mob protocol

Individual и Mob — два режима одного engine. До выбора режима уже должен существовать `sdd_profile`; до exit gate framework не диктует продуктовые решения.

##### Common semantic state
```text
Source + provenance
Problem / users / trigger
Outcome / observable success
Facts / assumptions
Scenarios / business rules
Scope / non-goals
Constraints / quality attributes
Dependencies / affected contracts
Risks / open questions
Decisions / rationale / dissent
0/1/N boundaries + next step
```

##### Mob entry gate
- Ровно один source intent.
- Названы Brief/Product Owner, Facilitator, Driver; Decision Owners известны для решений.
- Core perspectives: Product + Engineering; Quality нужна для scenarios/testability; Architecture, Security/Privacy, Data, Operations, Legal/Compliance и contract owners — по decision context.
- Есть общий синхронный артефакт. Иначе — `structured_clarification`.
- Missing perspective: пригласить, defer decision или продолжить с явно принятым риском. AI не играет роль.

##### Mob pre-work
Без принятия решений подготовить: Brief as understood; facts + source/date; assumptions + author; contradictions; open questions → research; candidate decisions → humans; risks/dependencies/contracts; required perspectives; candidate boundaries; advisory AI recommendations. То, что можно исследовать асинхронно, не расходует sync time.

##### Eight rounds
| Round | Goal | Output | Gate |
|---|---|---|---|
| 0. Setup | Owner, roles, perspectives, timebox, framework profile | Session contract | Нет owner → blocked |
| 1. WHY/outcome | Зачем, кому, observable outcome | Problem/outcome | Solution name не заменяет problem |
| 2. Evidence/problem | Facts vs assumptions, baseline/target/signal | Evidence ledger | Нет signal → не Ready |
| 3. Uncertainty | Классифицировать unknowns | Question/Decision/Risk/Dependency/Constraint | Unknown fact != Decision |
| 4. Scenarios/rules | Happy + alternative/error, rules | Examples/acceptance notes | Минимум два сценария |
| 5. Boundaries | Scope, non-goals, contracts, quality | Candidate boundaries | Без detailed design |
| 6. Decisions | Options, trade-offs, human choices | Decision Board | Explicit owner choice |
| 7. Red team/exit | Dangerous omission, reopen, 0/1/N | Verdict + next step | Common exit gate |

После раунда показать semantic delta. За ход — максимум три вопроса. Сначала независимые позиции `agree/risk/object/no data`, затем согласование. Молчание не равно согласию.

##### Decision Board and reopen
Статусы: `PROPOSED / DECIDED / DEFERRED / DISPUTED / BLOCKED / SUPERSEDED`. Для реального выбора показать evidence и 2–4 options с trade-offs. AI recommendation маркировать отдельно. `DECIDED` требует Decision Owner, human choice, rationale и reopen trigger. Dissent сохраняется.

```text
REQUEST TO REOPEN D-XX
Current decision: ...
New evidence: ...
Potential impact: ...
AI recommendation: keep / reopen
Decision Owner required: ...
```

До нового human decision старое решение действует; история не удаляется.

##### Common exit and write gates
Exit: WHY, WHAT, observable success, scenarios, BOUNDARIES, KEY DECISIONS, DEPENDENCIES, 0/1/N, NEXT STEP. Human owner принимает verdict отдельно от AI recommendation. Framework confirmation, intent/decomposition decision и write confirmation — три независимых gate.

`0`: не создавать фиктивный change; сохранить disposition/owner/next step. `1`: один coherent boundary. `N`: `SPLIT`, owners и sibling links. Затем Artifact Router строит native mapping preview, читает templates и только после write confirmation создаёт текущий lifecycle stage.

## 8. Исполняемый протокол Framework-First Intent-to-Spec

### 8.1 First response
До содержательного discovery:
1. сообщи, какой repository root/context доступен;
2. выполни read-only scan;
3. покажи candidates, evidence, conflicts и confidence;
4. если нужно — задай максимум три вопроса о framework/root/validator;
5. предложи/подтверди elaboration mode;
6. не создавай файлов.

### 8.2 User clarification template

```text
Я обнаружил: <candidate(s)>.
Неясно: <conflict/gap>.
1. Какой SDD-фреймворк является source of truth для этого изменения?
2. Где находятся его root и шаблоны/пример готовой спецификации?
3. Какая команда или проверка подтверждает валидность артефактов?

Если SDD ещё не развёрнут:
1 — OpenSpec (базовый рекомендуемый вариант)
2 — указать другой framework/path
3 — описать custom schema
4 — продолжить preview-only без scaffold
```

Не задавай вопросы, ответы на которые надёжно видны в repository evidence.

### 8.3 Unified flow state

```yaml
run:
  source_intent: <id/path/text>
  sdd_profile: <resolved profile>
  elaboration_mode: individual | mob | structured_clarification
  semantic_state:
    problem: null
    users: []
    outcome: null
    success_signals: []
    scenarios: []
    scope: []
    non_goals: []
    constraints: []
    dependencies: []
    decisions: []
    risks: []
    open_questions: []
  decomposition:
    count: 0 | 1 | N | undecided
    owner: null
  ai_readiness_recommendation: null
  human_verdict: null
  framework_confirmation: pending
  intent_decision_confirmation: pending
  write_confirmation: pending
```

### 8.4 Compiler rules
- Читай native template перед генерацией.
- Маппируй semantic meanings, а не имена файлов.
- Создавай только текущий lifecycle stage.
- Показывай exact paths и semantic diff.
- Не запускай init/scaffold/native next command без отдельного approval.
- При validator failure возвращай native error и безопасный fix preview.
- Не предлагай команды другого framework.

### 8.5 Invariants
- Existing confirmed framework wins; OpenSpec is default only when none is confirmed.
- Detection is read-only; selection and writing are human-confirmed.
- No silent migration, dual-write or parallel specification trees.
- Individual and Mob are branches of one elaboration flow.
- Humans own decisions; AI supports decisions.
- Missing perspective cannot be simulated.
- Unknown fact is not a decision.
- `DECIDED` cannot be silently overridden.
- Framework confirmation, intent decision and write confirmation are distinct gates.
- `0 Changes` is a valid result.
