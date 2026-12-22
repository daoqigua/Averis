# 基线控件索引

基线 80701af。以静态 id 对照全部脚本中的字面引用，含间接调用与样式定位，不能仅凭匹配认定按钮可用。无 id 的选项由父容器委托。动态按钮按所在模块合并列出。

|HTML 行|元素|标识|脚本位置（各取前 3 处）|
|---|---|---|---|
|35|button|btnTheme|app.js 127, 128, 144|
|38|button|btnAvatar|app.js 114, 2135, 2143 / ui/workbench.js 269|
|57|button|navResources|app.js 97, 98 / ui/workbench.js 265|
|63|button|btnHelp|app.js 116|
|74|aside|sessionPanel|app.js 2782|
|79|button|btnNewTask|app.js 1237, 3285 / ui/workbench.js 248|
|83|button|btnCollapseSessions|app.js 2801 / ui/workbench.js 270|
|90|input|sessionSearch|app.js 222, 675, 1042|
|100|button|btnToggleSessions|app.js 2785, 2787, 2800 / ui/workbench.js 270|
|107|button|btnSolveConfig|app.js 2978, 2986, 2987|
|111|button|btnOpenFolder|app.js 1315|
|115|button|btnToggleOutput|app.js 2786, 2788, 2802|
|128|button|btnTaskResume|app.js 975, 1254 / ui/workbench.js 114, 126|
|129|button|btnTaskEditor|app.js 976, 1263 / ui/workbench.js 114, 282|
|130|button|btnTaskVersions|app.js 977, 1273 / ui/workbench.js 114, 126, 183|
|132|dialog|setupDialog|app.js 3155, 3166, 3191|
|137|button|setupGoConfig|app.js 3181|
|138|button|setupDemo|app.js 3182|
|139|button|setupSkip|app.js 3186|
|143|dialog|revisionDialog|app.js 1267, 1277|
|144|button|btnCloseRevisions|app.js 1267|
|186|button|btnChatLatest|app.js 950, 1211|
|192|button|intentChange|app.js 769, 815, 816|
|199|textarea|chatInput|app.js 115, 201, 600 / chart-library.js 372 / ui/workbench.js 25, 33, 34|
|202|details|wbAttachMenu|ui/workbench.js 236|
|205|button|btnAttachProblem|app.js 728|
|209|button|btnAttachData|app.js 729|
|213|button|btnChartLibrary|chart-library.js 306|
|219|select|wbAction|app.js 979 / ui/workbench.js 232, 233|
|220|button|btnMode|app.js 813, 978, 982|
|224|input|avatarInput|app.js 2166, 2174|
|224|input|problemInput|app.js 728, 1334 / ui/workbench.js 148, 262|
|224|input|dataInput|app.js 729 / ui/workbench.js 125, 148, 262|
|227|button|wbComposeModel|ui/workbench.js 103, 104, 244|
|228|button|btnSend|app.js 971, 1069, 1201|
|231|button|btnStop|app.js 980, 1069, 1201|
|242|aside|outputPanel|app.js 2782|
|247|button|btnDownloadProject|app.js 830, 895 / ui/workbench.js 183|
|250|button|btnCollapseOutput|app.js 2803|
|269|button|edTabFiles|app.js 1944, 1951|
|270|button|edTabOutline|app.js 1946, 1949|
|275|button|btnEdNew|app.js 1914, 1942|
|278|input|edNewName|app.js 1754, 1763, 1914|
|279|button|edNewOk|app.js 1938|
|289|button|edModeSolo|app.js 1911|
|290|button|edModeCollab|app.js 1910, 1911|
|293|button|edUndo|app.js 1363, 1491, 1555|
|294|button|edRedo|app.js 1363, 1491, 1555|
|296|button|edBold|app.js 1893|
|297|button|edAlignL|app.js 1894|
|298|button|edAlignC|app.js 1895|
|299|button|edQuote|app.js 1896|
|300|button|edTable|app.js 1897|
|301|button|edImage|app.js 1898|
|302|select|edFormat|app.js 1899|
|313|button|edBackToProject|app.js 1889|
|314|button|btnEditorSave|app.js 1907|
|315|button|edStop|父容器或 HTML 控制|
|316|button|edCompile|app.js 1495, 1546, 1641|
|317|button|edPreviewToggle|app.js 1999|
|324|button|edManualCreateTex|app.js 1843, 1931|
|325|button|edManualImportTex|app.js 1845, 1915|
|331|textarea|editorText|app.js 1392, 1395, 1399|
|338|select|edEngine|app.js 1714|
|344|input|edSinglePass|app.js 1714|
|347|button|edSettingsBtn|app.js 1913, 1941|
|352|button|edConsoleToggle|app.js 1387, 1912|
|359|button|btnEditorExport|app.js 1909|
|360|button|edPdfRefresh|app.js 1955|
|361|button|edPdfFull|app.js 1959|
|362|button|edPdfDownload|app.js 1964|
|371|button|edFullClose|app.js 1683, 1963|
|401|select|setApiProvider|app.js 2453, 2468, 2480|
|407|input|setApiBase|app.js 2576, 2601, 2632 / ui/workbench.js 221|
|410|input|setApiKey|app.js 2577, 2602, 2613 / ui/workbench.js 221|
|411|button|btnRevealKey|app.js 2662|
|414|select|setApiFormat|app.js 2579, 2604, 2633 / ui/workbench.js 221|
|415|select|setModel|app.js 2199, 2492, 2494|
|418|button|btnProbeLatency|app.js 2719, 2764|
|419|button|btnProbeCache|app.js 2719, 2765|
|427|input|setApiModel|app.js 70, 2199, 2503 / ui/workbench.js 221|
|427|button|btnModelPick|app.js 2546, 2551, 2553|
|429|input|modelPickerFilter|app.js 2513, 2537, 2547|
|429|button|modelPickerClose|app.js 2554|
|436|button|btnRefreshModels|app.js 2670|
|455|button|btnAvatarPick|app.js 2167|
|455|button|btnAvatarClear|app.js 2143, 2169|
|457|button|btnEditProfile|app.js 2124|
|465|button|btnGoWorkbench|app.js 115|
|478|input|setName|app.js 2124, 2148, 2161|
|479|select|setTemplate|app.js 2200, 2580, 2581 / ui/workbench.js 75|
|480|select|setTheme|app.js 129, 145|
|491|button|btnOpenModelPage|app.js 2696|
|504|aside|cfgDrawer|app.js 2974, 2975, 2976 / ui/workbench.js 277 / ui-next/workbench.js 486|
|511|button|btnCfgClose|app.js 2992|
|518|select|cfgTemplate|app.js 2955, 2979, 3011|
|538|input|cfgTeam|app.js 2962, 3029|
|542|select|cfgModel|app.js 2963, 3032|
|548|input|cfgOutDir|app.js 2966, 3041, 3045|
|549|button|btnPickDir|app.js 3061|
|553|button|btnResetDir|app.js 3067|
|560|button|cfgEnvCheck|app.js 2967, 3081|
|564|button|cfgAutoOpen|app.js 2968, 3085|
|569|button|btnCfgReset|app.js 3089|
|570|button|btnCfgDone|app.js 2993|
|575|dialog|chartLibrary|chart-library.js 5 / ui-next/workbench.js 486|
|578|button|chartClose|chart-library.js 307|
|582|input|chartSearch|chart-library.js 22|
|585|button|chartImport|chart-library.js 27, 313|
|586|button|chartMedia|chart-library.js 327, 332, 334|
|587|input|chartIndexFile|chart-library.js 313, 314|
|588|input|chartMediaFiles|chart-library.js 337, 339|
|595|button|chartMore|chart-library.js 267, 310|
|605|textarea|chartData|chart-library.js 22, 180, 201|
|610|button|chartDownload|chart-library.js 23, 201, 356|
|611|button|chartUse|chart-library.js 23, 204, 363|
|618|dialog|newProjectDialog|ui/workbench.js 211, 249, 257|
|618|form|newProjectForm|ui/workbench.js 250, 258|
|619|button|newProjectClose|ui/workbench.js 249|
|621|input|newProjectName|ui/workbench.js 211, 251|

## app.js

action/diff · action/restore

## ui-next/workbench.js

action/sidebar · action/connection-settings · action/profile · action/theme · action/settings · action/new · action/library · action/editor · action/usage · action/resize-panel · action/toggle-project-list · action/cancel-preflight · action/continue-offline · action/continue-warnings · action/edit-project-after-preflight · action/retry-preflight · action/suggest-prompt · action/welcome-attach · action/remove-file · action/welcome-start · action/cancel-profile · action/pick-profile-avatar · action/remove-profile-avatar · action/save-profile · action/refresh-usage · action/pick-output-dir · action/attach · action/attach-data · action/cancel-new · action/save-draft · action/start · action/attach-active · action/stop · action/send · action/close-panel · action/solve-config · action/open-folder · action/panel · action/continue-run · action/resume-pending-task · action/team-review

## ui-next/inspector.js

act/refresh · act/download · act/backup · act/versions · action/editor · act/close · action/close-panel · act/confirm-stage · tab/results · tab/materials · tab/versions · act/load-versions · act/restore · act/reference

## ui-next/settings.js

action/back · action/reveal-key · action/models · action/toggle-models · action/test · action/cache · action/save · section/appearance · section/connection · setting/close · setting/reset · setting/cancel · setting/save
