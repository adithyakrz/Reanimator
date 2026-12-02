# Requirements Document

## Introduction

Reanimator is a TypeScript tool (Kiroween category: Resurrection) that brings abandoned open-source npm packages back to life. It has two capabilities. The Scanner reads a package.json or package-lock.json and flags dead or unmaintained dependencies using npm registry data. The Resurrection_Job runs four steps on a chosen package: Analyze (write a behavior spec), Test (generate fast-check property-based tests and input generators), Patch (apply one narrow modernization, such as CommonJS to dual ESM/CJS), and Prove (run identical pinned-seed random inputs through the Original_Version and the Patched_Version and compare results).

Random testing provides evidence of equivalence. It is not formal proof, and every report states this. Untrusted package code runs in a child process with timeouts. The first version supports npm only. The interface is a CLI first, followed by a dark web dashboard showing a graveyard of tombstones, a resurrection progress view, and a final equivalence report. The dashboard is styled as a Victorian laboratory with hand-built SVG instruments (Requirement 15), and the pipeline streams a plain-text log of what it did (Requirement 16).

### Priority Legend

Each requirement carries a priority label directly under its heading. Implementation tasks are ordered MVP first, then Simple scanner, then Stretch dashboard.

- **MVP**: Core resurrection pipeline and CLI. Built first.
- **Simple**: Scanner functionality, kept deliberately simple. Built second.
- **Stretch**: Web dashboard, including its laboratory visual design and the pipeline log events. Built last.

## Glossary

- **Reanimator**: The overall tool, comprising the Scanner, the Resurrection_Pipeline, the CLI, and the Dashboard.
- **Scanner**: The component that parses a Manifest and flags Flagged_Packages using Registry_Data.
- **Manifest**: A package.json or package-lock.json file given to the Scanner.
- **Registry_Data**: Metadata about a package fetched from the npm registry, including last publish date and deprecated flag.
- **Staleness_Threshold**: The number of days since last publish after which a package is considered unmaintained. The default is 730 days.
- **Flagged_Package**: A dependency that is deprecated or whose last publish date is older than the Staleness_Threshold.
- **Unknown_Status**: A status assigned to a package whose Registry_Data could not be retrieved.
- **Registry_Timeout**: The maximum time the Scanner waits for one registry request, 10 seconds.
- **Resurrection_Job**: One run of the four steps (Analyze, Test, Patch, Prove) against a single chosen package.
- **Resurrection_Pipeline**: The shared implementation of the Resurrection_Job, used by both the CLI and the Dashboard.
- **Analyzer**: The component that performs the Analyze step.
- **Behavior_Spec**: A document produced by the Analyzer describing the exported functions of a package, their parameter and return types, and observed behavior.
- **Test_Generator**: The component that performs the Test step.
- **Property_Test**: A fast-check property-based test that captures the current behavior of an exported function of the Original_Version.
- **Input_Generator**: A fast-check arbitrary that produces random inputs for a Property_Test.
- **Patcher**: The component that performs the Patch step.
- **Original_Version**: The unmodified package as obtained from the npm registry.
- **Patched_Version**: The modernized copy of the Original_Version produced by the Patcher.
- **Working_Copy**: A copy of the Original_Version on which the Patcher operates.
- **Dual_Package**: A package that provides both a CommonJS entry point and an ESM entry point.
- **CJS_Entry_Point**: The Patched_Version entry loaded with require.
- **ESM_Entry_Point**: The Patched_Version entry loaded with import.
- **Public_Export_Names**: The set of names exported by a package.
- **Prover**: The component that performs the Prove step.
- **Pinned_Seed**: A fixed numeric seed given to fast-check so that random inputs are reproducible.
- **Case**: One generated input evaluated against one function.
- **Mismatch**: A Case where the Patched_Version result differs from the Original_Version result by deep equality of return values, or by name or message of a thrown error.
- **Timeout_Case**: A Case that exceeded the per-call timeout.
- **Non_Deterministic_Function**: A function whose results differ between two runs of the Original_Version using the same Pinned_Seed inputs.
- **Sandbox**: The component that runs package code in a child process with the limits defined in Requirement 7.
- **Per_Call_Timeout**: The maximum time for one function call in the Sandbox, 5 seconds.
- **Overall_Timeout**: The maximum time for one Sandbox execution, 30 seconds. An npm install uses the Install_Timeout instead.
- **Install_Timeout**: The maximum time for the npm install of a package, 120 seconds by default and configurable.
- **Output_Size_Cap**: The maximum number of bytes of output captured from a Sandbox child process, 1 MiB.
- **Equivalence_Report**: The output of the Prover and report generator containing the verdict, properties, Cases, per-entry-point results, and disclaimer.
- **Verdict**: The value "pass", "fail", or "inconclusive" in the Equivalence_Report.
- **Functions_Total**: The number of exported functions in the Behavior_Spec.
- **Functions_Compared**: The number of functions compared, which is Functions_Total minus the number of Non_Deterministic_Functions.
- **Disclaimer**: The statement "Random testing is evidence of equivalence, not formal proof."
- **CLI**: The command-line interface of Reanimator.
- **Dashboard**: The dark Halloween web interface of Reanimator.
- **Graveyard**: The Dashboard view that lists Flagged_Packages as tombstones.
- **Tombstone**: A Graveyard element representing one Flagged_Package.
- **Progress_View**: The Dashboard view showing the status of the Analyze, Test, Patch, and Prove steps.
- **Report_View**: The Dashboard view showing the Equivalence_Report.
- **Package_Spec**: A package name or a `name@version` string that identifies one npm package, as accepted by the CLI "resurrect" command.
- **Resurrect_Form**: The Graveyard form that starts a Resurrection_Job from a Package_Spec, an optional Pinned_Seed, and an optional number of Cases.
- **Mismatch_Detail**: The recorded data of one Mismatch in the Equivalence_Report: function name, input, entry point, Original_Version result, and Patched_Version result.
- **Detail_Cap**: The maximum number of Mismatch_Details, and separately of recorded Timeout_Cases, that the Report_View shows for one property. The value is 10.
- **Job_History**: The in-memory list of Resurrection_Jobs started since the local web server process started.
- **Job_Summary**: One entry returned for the Job_History: job id, Package_Spec, status (running, finished, or error), Verdict (null unless finished), start time, and Report_Totals (null unless finished).
- **History_List**: The Dashboard list that shows the Job_History.
- **In_Flight_Request**: A request from the Dashboard to the local web server that was sent and has not yet completed.
- **Stop_Notice**: A plain-words message in the Progress_View and Report_View that explains why a Resurrection_Job stopped.
- **Laboratory_Theme**: The visual concept of the Dashboard: a Victorian mad scientist's laboratory that resurrects dead packages.
- **Design_Token**: A named CSS custom property of the Dashboard stylesheet that holds one color, size, or font value.
- **Token_Pair**: A foreground Design_Token and the background Design_Token it is drawn on, for text or for a meaningful graphic.
- **Accessible_Text_Variant**: A lighter or darker value of a Design_Token that meets the contrast ratio for text, used where the base Design_Token does not.
- **Component_Library**: The shared CSS classes and small DOM helper functions for panel, gauge, badge, button, table, and Log_View that every Dashboard view uses.
- **Assembly_Line**: The Dashboard header that shows the stations Analyze, Test, Patch, Prove, and Alive with a live status for each.
- **Alive_Station**: The last Assembly_Line station. It is derived from the Verdict and from a stopped or errored job, not from a step event.
- **Instrument**: A hand-built SVG figure for one stage: the Analyze slide, the Test strip chart, the Patch table, or the Prove certificate.
- **Anatomy_Diagram**: The Analyze Instrument figure that shows each exported function of the package as a compared, excluded, or unprobed part.
- **Strip_Chart**: The Test Instrument figure that shows one tick for each property of the Equivalence_Report on a moving-paper trace.
- **Certificate**: The Prove Instrument figure, a sealed parchment that shows the Verdict, the coverage line, the Pinned_Seed, the Disclaimer, and the Report_Hash.
- **Report_Hash**: The SHA-256 hash, written as 64 lowercase hexadecimal characters, of the exact bytes of the report.json download. It is a hash of the report, not a digital signature.
- **Apparatus**: The central Tesla-coil figure of the Dashboard whose look is a pure function of the real job state.
- **Apparatus_State**: One of dormant (no job), charging (a step before Prove is running or done and Prove has not started), discharging (Prove is running), alive (Verdict pass), failed (Verdict fail, a stopped job, or a job error), or inconclusive (Verdict inconclusive).
- **Ledger**: The History_List presented as a bound table with a totals row.
- **Specimen_Shelf**: The shelf of jars, one jar for each Job_Summary in the Job_History.
- **Report_Totals**: The sums over one Equivalence_Report of Functions_Compared, Functions_Total, Cases, Mismatches, and Timeout_Cases, returned by the local web server in the Job_Summary of a finished job.
- **Log_Event**: A JobEvent of type "log" with a step, a level (info, warn, or error), a plain-text message built from real pipeline values, and a time.
- **Log_View**: The Dashboard view that lists Log_Events as monospace text, filterable by level and by step.
- **Log_Cap**: The maximum number of Log_Events the local web server stores for one job. The value is 500.
- **Plate**: An optional public-domain engraving image shown beside an Instrument.
- **Plate_Manifest**: The optional JSON file src/web/assets/plates/plates.json that lists the Plates with their source and attribution.
- **Reduced_Motion_Preference**: The browser setting prefers-reduced-motion: reduce.

## Requirements

### Requirement 1: Scanner Manifest Parsing

**Priority:** Simple

**User Story:** As a maintainer, I want to point the Scanner at a package.json or package-lock.json, so that I get the list of dependencies to check.

#### Acceptance Criteria

1. WHEN a valid package.json is provided, THE Scanner SHALL extract the names and version ranges from the dependencies, devDependencies, and optionalDependencies fields.
2. WHEN a valid package-lock.json with lockfileVersion 1, 2, or 3 is provided, THE Scanner SHALL extract the name and resolved version of each locked package.
3. WHEN the same package name appears more than once in a Manifest, THE Scanner SHALL record that package name once for each distinct resolved version.
4. IF the Manifest file does not exist, THEN THE Scanner SHALL return an error that names the missing file path.
5. IF the Manifest content is not valid JSON, THEN THE Scanner SHALL return an error that states the file is not valid JSON and names the file path.
6. IF the Manifest content is valid JSON but contains no recognized dependency fields, THEN THE Scanner SHALL return an empty dependency list and report zero dependencies.
7. THE Scanner SHALL accept only files named package.json or package-lock.json.

### Requirement 2: Scanner Flagging of Deprecated and Unmaintained Packages

**Priority:** Simple

**User Story:** As a maintainer, I want dead or unmaintained dependencies flagged using npm registry data, so that I know which packages to resurrect.

#### Acceptance Criteria

1. WHEN Registry_Data for a package is retrieved, THE Scanner SHALL mark the package as Flagged_Package with reason "deprecated" if the registry marks the resolved version as deprecated.
2. WHEN Registry_Data for a package is retrieved, THE Scanner SHALL mark the package as Flagged_Package with reason "stale" if the last publish date is more than the Staleness_Threshold days before the scan time.
3. THE Scanner SHALL use a default Staleness_Threshold of 730 days.
4. WHERE the user supplies a Staleness_Threshold value, THE Scanner SHALL use the supplied value in place of the default.
5. IF the registry request for a package exceeds the Registry_Timeout, THEN THE Scanner SHALL assign Unknown_Status to that package and continue scanning the remaining packages.
6. IF the registry returns an error or an unparseable response for a package, THEN THE Scanner SHALL assign Unknown_Status to that package and continue scanning the remaining packages.
7. WHEN a package is both deprecated and stale, THE Scanner SHALL report the package once with both reasons.
8. WHEN the same package name and version appears more than once in the scan input, THE Scanner SHALL report that package once.
9. WHEN a scan completes, THE Scanner SHALL output, for each package, the name, resolved version, last publish date, status (ok, deprecated, stale, or unknown), and reasons.

### Requirement 3: Analyze Step

**Priority:** MVP

**User Story:** As a maintainer, I want the package source and types analyzed into a behavior spec, so that I know what the package does before changing it.

#### Acceptance Criteria

1. WHEN a Resurrection_Job starts for a package, THE Analyzer SHALL obtain the Original_Version of the package from the npm registry into a local working directory with install lifecycle scripts disabled.
2. WHEN the Original_Version is obtained, THE Analyzer SHALL read the package source files and any type declaration files referenced by the package.json types or typings field.
3. THE Analyzer SHALL produce a Behavior_Spec listing each exported function name, its parameter names and types, its return type, and its module format (CommonJS or ESM).
4. WHERE the package provides no type declarations, THE Analyzer SHALL infer parameter and return types from the source and mark each inferred type as "inferred".
5. WHEN the Analyzer cannot determine a type for a parameter, THE Analyzer SHALL record the type as "unknown" in the Behavior_Spec.
6. IF the package cannot be found in the npm registry, THEN THE Analyzer SHALL stop the Resurrection_Job and report the package name as not found.
7. IF the package has no exported functions, THEN THE Analyzer SHALL stop the Resurrection_Job and report that no testable exports were found.
8. WHEN analysis completes, THE Analyzer SHALL write the Behavior_Spec to a file in the job output directory.

### Requirement 4: Test Step

**Priority:** MVP

**User Story:** As a maintainer, I want fast-check property tests and input generators created from the behavior spec, so that the current behavior of the package is captured.

#### Acceptance Criteria

1. WHEN a Behavior_Spec is available, THE Test_Generator SHALL generate one Property_Test for each exported function listed in the Behavior_Spec.
2. THE Test_Generator SHALL generate one Input_Generator for each distinct parameter type found in the Behavior_Spec.
3. WHEN a parameter type is "unknown", THE Test_Generator SHALL use an Input_Generator that produces values of any JSON-compatible type.
4. WHEN the Test_Generator completes, THE Test_Generator SHALL write each Property_Test and Input_Generator to TypeScript files in the job output directory.
5. THE Test_Generator SHALL generate Property_Tests that run against the Original_Version and assert only that a call returns the same value or throws the same error across repeated calls with the same input.
6. IF a generated file does not compile under the TypeScript compiler, THEN THE Test_Generator SHALL report the compiler error and the file name and stop the Resurrection_Job.
7. THE Test_Generator SHALL accept a Pinned_Seed value and apply that value to all generated Property_Tests.

### Requirement 5: Patch Step

**Priority:** MVP

**User Story:** As a maintainer, I want one narrow modernization applied to the package, so that the package works in modern module systems without changing how it behaves.

#### Acceptance Criteria

1. WHEN a Resurrection_Job reaches the Patch step, THE Patcher SHALL create the Working_Copy of the Original_Version and apply all changes to the Working_Copy only.
2. WHEN the Original_Version is a CommonJS-only package, THE Patcher SHALL produce a Patched_Version that provides both a CJS_Entry_Point and an ESM_Entry_Point declared in the package.json exports field.
3. THE Patcher SHALL produce a Patched_Version whose Public_Export_Names are identical to the Public_Export_Names of the Original_Version.
4. THE Patcher SHALL produce a Patched_Version whose package.json dependencies, devDependencies, peerDependencies, and optionalDependencies lists contain no package names that are absent from the Original_Version package.json.
5. WHEN the Patcher completes, THE Patcher SHALL write a patch summary listing each file added or modified in the Working_Copy.
6. IF the Original_Version is already a Dual_Package, THEN THE Patcher SHALL stop the Resurrection_Job with a "no patch applied" report that states the package already provides both entry points.
7. IF the Patcher cannot produce an ESM_Entry_Point that exposes all Public_Export_Names, THEN THE Patcher SHALL stop the Resurrection_Job with a report that lists the missing export names.
8. THE Patcher SHALL leave the Original_Version files unchanged.

### Requirement 6: Prove Step

**Priority:** MVP

**User Story:** As a maintainer, I want the same random inputs run through the original and patched package, so that I have evidence the patch kept behavior unchanged.

#### Acceptance Criteria

1. WHEN a Resurrection_Job reaches the Prove step, THE Prover SHALL generate inputs from the Input_Generators using a Pinned_Seed.
2. THE Prover SHALL run 100 Cases per Property_Test by default.
3. WHERE the user supplies a number of Cases, THE Prover SHALL run the supplied number of Cases per Property_Test.
4. THE Prover SHALL pass identical inputs for each Case to the Original_Version and to the Patched_Version.
5. THE Prover SHALL load the Patched_Version through the CJS_Entry_Point using require and through the ESM_Entry_Point using import, and run the same inputs through each entry point.
6. THE Prover SHALL compare the result of each entry point of the Patched_Version against the result of the Original_Version for each Case.
7. WHEN both versions return a value for a Case, THE Prover SHALL compare the return values by deep equality.
8. WHEN either version throws an error for a Case, THE Prover SHALL compare the thrown errors by error name and error message.
9. WHEN the Prover starts the comparison, THE Prover SHALL first run the Original_Version a second time against the same Pinned_Seed inputs and compare the two Original_Version runs for each function.
10. IF the results of a function differ between the two Original_Version runs, THEN THE Prover SHALL classify the function as a Non_Deterministic_Function, exclude the function from the equivalence comparison, and record the function name and the reason.
11. IF a Case in either version exceeds the Per_Call_Timeout, THEN THE Prover SHALL record the Case as a Timeout_Case and continue with the next Case.
12. IF a Case produces a Mismatch in either entry point of the Patched_Version, THEN THE Prover SHALL record the function name, the input, the entry point, the Original_Version result, and the Patched_Version result.
13. WHEN a Resurrection_Job is run twice with the same Pinned_Seed, the same package version, and the same number of Cases, THE Prover SHALL generate identical inputs in both runs.
14. IF the Pinned_Seed is not supplied by the user, THEN THE Prover SHALL select a seed, use the selected seed, and record the selected seed in the Equivalence_Report.

### Requirement 7: Sandbox Child-Process Execution

**Priority:** MVP

**User Story:** As a maintainer, I want untrusted package code to run in a child process with limits, so that a hanging or noisy package does not stall or flood the Reanimator process.

#### Acceptance Criteria

1. THE Sandbox SHALL execute all code from the Original_Version and the Patched_Version in a child process separate from the Reanimator process.
2. THE Sandbox SHALL terminate a child process that runs longer than the Overall_Timeout of 30 seconds, except an npm install, which it SHALL terminate when it runs longer than the Install_Timeout of 120 seconds.
3. THE Sandbox SHALL terminate a function call that runs longer than the Per_Call_Timeout of 5 seconds and report the call as a Timeout_Case.
4. THE Sandbox SHALL capture at most the Output_Size_Cap of output from a child process and discard any additional output.
5. WHEN the Sandbox obtains a package from the npm registry, THE Sandbox SHALL disable install lifecycle scripts.
6. IF a child process exits with a non-zero exit code or is terminated by a timeout, THEN THE Sandbox SHALL return the exit code or the timeout reason to the caller and the Reanimator process SHALL continue running.
7. THE Sandbox SHALL provide only these behaviors: child-process execution, the Overall_Timeout, the Per_Call_Timeout, the Output_Size_Cap, and disabled install lifecycle scripts, and THE Sandbox SHALL make no claim of filesystem isolation or environment isolation.
8. THE Sandbox SHALL be documented as not a security boundary, and THE CLI and the project documentation SHALL display a warning that untrusted code should only be run in a disposable environment such as a container or a virtual machine.

### Requirement 8: Equivalence Report

**Priority:** MVP

**User Story:** As a maintainer, I want an equivalence report in JSON and Markdown, so that I can review and automate decisions about the patch.

#### Acceptance Criteria

1. WHEN the Prove step completes, THE Equivalence_Report generator SHALL produce an Equivalence_Report that contains the package name, package version, Pinned_Seed, number of Cases per Property_Test, and, for each property, the property name, the number of Cases run, the number of Mismatches, the number of Timeout_Cases, and a pass or fail result.
2. THE Equivalence_Report SHALL set the Verdict to "pass" only when the number of Mismatches is zero, the number of Timeout_Cases is zero across all compared functions and both entry points of the Patched_Version, and Functions_Compared is at least 1.
3. IF the number of Mismatches is greater than zero or the number of Timeout_Cases is greater than zero, THEN THE Equivalence_Report SHALL set the Verdict to "fail".
4. THE Equivalence_Report SHALL record the results separately for the CJS_Entry_Point and for the ESM_Entry_Point.
5. IF a Mismatch or Timeout_Case occurs in either entry point, THEN THE Equivalence_Report SHALL set the Verdict to "fail".
6. THE Equivalence_Report SHALL list each Non_Deterministic_Function with the function name and the reason, and SHALL state that the listed functions were excluded from the equivalence comparison.
7. THE Equivalence_Report SHALL include the Disclaimer in every output format.
8. THE Equivalence_Report generator SHALL write the Equivalence_Report as a JSON file and as a Markdown file.
9. FOR ALL valid Equivalence_Report objects, serializing to JSON and then parsing the JSON SHALL produce an object equal to the original Equivalence_Report (round-trip property).
10. IF the Resurrection_Job stops before the Prove step completes, THEN THE Equivalence_Report generator SHALL produce a report with Verdict "fail" that names the step that stopped and the reason, and includes the Disclaimer.
11. THE Equivalence_Report SHALL record Functions_Total and Functions_Compared and display them as "Functions compared: N of M" in the Markdown output, where N is Functions_Compared and M is Functions_Total.
12. IF no Mismatch exists, no Timeout_Case exists, the Resurrection_Job did not stop, and Functions_Compared is zero, THEN THE Equivalence_Report SHALL set the Verdict to "inconclusive" and add a warning that no functions were compared.

### Requirement 9: Command-Line Interface

**Priority:** MVP

**User Story:** As a maintainer, I want CLI commands for scanning and resurrecting, so that I can use Reanimator from a terminal and from automation.

#### Acceptance Criteria

1. THE CLI SHALL provide a "scan" command that accepts the path to a Manifest.
2. THE CLI SHALL provide a "resurrect" command that accepts a package name.
3. WHERE the user supplies the --threshold option, THE CLI SHALL pass the supplied number of days to the Scanner as the Staleness_Threshold.
4. WHERE the user supplies the --seed option, THE CLI SHALL pass the supplied number to the Prover as the Pinned_Seed.
5. WHERE the user supplies the --runs option, THE CLI SHALL pass the supplied number to the Prover as the number of Cases per Property_Test.
6. WHERE the user supplies the --out option, THE CLI SHALL write job output files to the supplied directory.
7. WHERE the user supplies the --json option, THE CLI SHALL write machine-readable JSON to standard output and write no other content to standard output.
8. WHEN the user runs the "resurrect" command, THE CLI SHALL print a warning that the Sandbox is not a security boundary and that untrusted code should only be run in a disposable environment such as a container or a virtual machine.
9. WHEN a "scan" command completes and no Flagged_Package exists, THE CLI SHALL exit with code 0.
10. WHEN a "scan" command completes and at least one Flagged_Package exists, THE CLI SHALL exit with code 1.
11. WHEN a "resurrect" command completes with Verdict "pass", THE CLI SHALL exit with code 0.
12. WHEN a "resurrect" command completes with Verdict "fail", THE CLI SHALL exit with code 1.
13. IF the user supplies an unknown command, an unknown option, or an invalid option value, THEN THE CLI SHALL print a usage message and exit with code 2.
14. IF an internal error stops a command, THEN THE CLI SHALL print the error message to standard error and exit with code 3.
15. WHEN the user runs the CLI with the --help option, THE CLI SHALL print the usage of each command and exit with code 0.
16. WHEN a "resurrect" command completes with Verdict "inconclusive", THE CLI SHALL exit with code 1.

### Requirement 10: Dashboard Theme and Shell

**Priority:** Stretch

**User Story:** As a user, I want a dark Halloween dashboard, so that using Reanimator is fun and fits the Kiroween theme.

#### Acceptance Criteria

1. WHEN a user opens the Dashboard, THE Dashboard SHALL display a dark-themed page with a Halloween visual style that includes a page title containing the text "Reanimator".
2. THE Dashboard SHALL provide navigation to the Graveyard, the Progress_View, and the Report_View.
3. THE Dashboard SHALL render text with a contrast ratio of at least 4.5:1 against its background.
4. WHERE the user has set a reduced-motion preference in the browser, THE Dashboard SHALL display the Dashboard without animation.
5. THE Dashboard SHALL be served by a local web server started from the CLI.
6. IF the Dashboard cannot reach the local web server, THEN THE Dashboard SHALL display a message that states the server is unreachable.

### Requirement 11: Graveyard and Resurrection Progress View

**Priority:** Stretch

**User Story:** As a user, I want a graveyard of tombstones and a progress view, so that I can pick a dead package and watch it come back to life.

#### Acceptance Criteria

1. WHEN a scan completes, THE Graveyard SHALL display one Tombstone for each Flagged_Package.
2. THE Tombstone SHALL display the package name, the resolved version, the last publish date, and the flag reasons.
3. WHEN a Manifest has no Flagged_Package, THE Graveyard SHALL display a message that no dead packages were found.
4. WHEN the user selects a Tombstone and starts a resurrection, THE Dashboard SHALL start a Resurrection_Job for that package using the Resurrection_Pipeline.
5. WHILE a Resurrection_Job is running, THE Progress_View SHALL display the four steps Analyze, Test, Patch, and Prove, and the status of each step as pending, running, succeeded, or failed.
6. WHEN a step of the Resurrection_Job changes status, THE Progress_View SHALL update the displayed status of that step within 1 second.
7. IF a step of the Resurrection_Job fails, THEN THE Progress_View SHALL mark the step as failed and display the failure reason.
8. WHEN the Prove step completes, THE Dashboard SHALL show the Report_View.

### Requirement 12: Final Report View

**Priority:** Stretch

**User Story:** As a user, I want a final equivalence report shown in the dashboard, so that I can see at a glance whether the resurrection is safe.

#### Acceptance Criteria

1. WHEN the Verdict is "pass", THE Report_View SHALL display the Verdict in green.
2. WHEN the Verdict is "fail", THE Report_View SHALL display the Verdict in red.
3. THE Report_View SHALL display the Verdict as text in addition to its color.
4. THE Report_View SHALL display the properties, the number of Cases, the number of Mismatches, the number of Timeout_Cases, the results for the CJS_Entry_Point and the ESM_Entry_Point, and the Non_Deterministic_Functions with reasons.
5. THE Report_View SHALL display the Disclaimer for every Verdict.
6. THE Report_View SHALL provide links to download the Equivalence_Report as JSON and as Markdown.
7. WHEN the Verdict is "inconclusive", THE Report_View SHALL display the Verdict text "INCONCLUSIVE" in amber.
8. THE Report_View SHALL display the "Functions compared: N of M" coverage line, where N is Functions_Compared and M is Functions_Total.

### Requirement 13: Scope Constraints

**Priority:** MVP

**User Story:** As a maintainer of Reanimator, I want the scope fixed for the first version, so that the delivery stays small and consistent across the CLI and the Dashboard.

#### Acceptance Criteria

1. THE Reanimator SHALL be implemented in TypeScript.
2. THE Reanimator SHALL support packages from the npm registry only.
3. IF the user supplies a package source other than the npm registry, THEN THE Reanimator SHALL report that only npm is supported in this version.
4. THE Dashboard SHALL invoke the same Scanner implementation and the same Resurrection_Pipeline implementation that the CLI uses.
5. THE Reanimator SHALL run all Resurrection_Job steps on the same Resurrection_Pipeline regardless of whether the CLI or the Dashboard started the job.
### Requirement 14: Dashboard Usability
**Priority:** Stretch
**User Story:** As a user, I want to start a resurrection by package name, see exactly which Cases failed, find my earlier jobs, and get clear messages when something goes wrong, so that I can use the Dashboard without the CLI.
#### Acceptance Criteria
1. THE Graveyard SHALL display a Resurrect_Form with a required Package_Spec field, an optional seed field, an optional runs field, and a submit button.
2. IF the Package_Spec field is empty when the Resurrect_Form is submitted, THEN THE Resurrect_Form SHALL display a validation message next to the field and send no request.
3. IF the Package_Spec is not an npm package name with an optional version, including any git, GitHub, file, http, https, or path source, THEN THE Resurrect_Form SHALL display a validation message that states only npm packages are supported in this version and send no request.
4. IF a seed value is entered and is not an integer, THEN THE Resurrect_Form SHALL display a validation message next to the seed field and send no request.
5. IF a runs value is entered and is not a positive integer, THEN THE Resurrect_Form SHALL display a validation message next to the runs field and send no request.
6. THE Resurrect_Form SHALL apply the same Package_Spec, seed, and runs rules as the local web server, so that the local web server never rejects a value the Resurrect_Form accepted as malformed.
7. WHEN the Resurrect_Form is valid and submitted, THE Dashboard SHALL send a POST /api/jobs request containing the Package_Spec and only those of seed and runs that the user entered.
8. WHEN the local web server accepts the request and returns a job id, THE Dashboard SHALL show the Progress_View for that job id.
9. WHEN a property in the Report_View has Mismatches, THE Report_View SHALL display, for each Mismatch shown, the function name, the input, the entry point (CJS or ESM), the Original_Version result, and the Patched_Version result.
10. WHEN a property in the Report_View has Timeout_Cases, THE Report_View SHALL display the number of Timeout_Cases for that function and, for each recorded Timeout_Case shown, the entry point, the Case number, whether the Original_Version or the Patched_Version timed out, and the timeout reason.
11. THE Report_View SHALL show at most the Detail_Cap of Mismatch_Details and at most the Detail_Cap of recorded Timeout_Cases for each property, and SHALL display the number of Mismatches and Timeout_Cases that are not shown.
12. WHEN the Equivalence_Report records fewer Mismatch_Details or Timeout_Cases than it counts, THE Report_View SHALL include the unrecorded ones in the number not shown.
13. THE Report_View SHALL render every input and result value from the Equivalence_Report as plain text and SHALL NOT interpret any value as HTML.
14. THE Report_View SHALL shorten any single displayed input or result value longer than 500 characters and SHALL mark the value as shortened.
15. THE local web server SHALL keep a Job_History of every Resurrection_Job started since the local web server process started.
16. WHEN the Dashboard sends GET /api/jobs, THE local web server SHALL return one Job_Summary for each job in the Job_History, newest first.
17. THE local web server SHALL take the Verdict of a Job_Summary from the Equivalence_Report of that job and SHALL set the Verdict to null for a job that is running or ended with an error.
18. WHEN the Graveyard is displayed, THE Dashboard SHALL display the History_List with, for each Job_Summary, the Package_Spec, the status, the Verdict as text, the start time, and a link to the Progress_View of that job.
19. WHEN a Job_Summary has status finished, THE History_List SHALL also show a link to the Report_View of that job.
20. WHEN the Job_History is empty, THE History_List SHALL display a message that no jobs have run since the server started.
21. WHEN the user loads or reloads the page at the Progress_View address of a job, THE Dashboard SHALL restore the Progress_View of that job from the local web server.
22. WHEN the user loads or reloads the page at the Report_View address of a finished job, THE Dashboard SHALL restore the Report_View of that job from the local web server.
23. IF the local web server does not know the job id of a Progress_View or Report_View address, THEN THE Dashboard SHALL display a message that the job is unknown and that jobs are kept only until the server restarts, with a link to the Graveyard.
24. IF the user opens the Report_View address of a job that is still running, THEN THE Dashboard SHALL display a message that the report is not ready, with a link to the Progress_View of that job.
25. THE Job_History SHALL last only as long as the local web server process, and persistence of the Job_History across server restarts is outside the scope of this version.
26. WHILE a manifest scan is an In_Flight_Request, THE Graveyard SHALL display a loading indicator with the text "Scanning...".
27. WHILE a request to start a Resurrection_Job is an In_Flight_Request, THE Graveyard SHALL display a loading indicator with the text "Starting resurrection...".
28. WHILE a manifest scan or a request to start a Resurrection_Job is an In_Flight_Request, THE Dashboard SHALL disable the manifest file input, every "Resurrect" button, and the Resurrect_Form submit button, and SHALL enable them again when the request completes with a success or a failure.
29. IF the local web server answers a request to start a Resurrection_Job with status 409, THEN THE Dashboard SHALL display a message that a resurrection is already running and, WHERE the Job_History lists a running job, a link to the Progress_View of that job.
30. IF the local web server answers a request to start a Resurrection_Job with status 400 for an unsupported package source, THEN THE Dashboard SHALL display a message that only npm packages are supported in this version.
31. IF a request from the Dashboard fails because the local web server cannot be reached, THEN THE Dashboard SHALL display the message "The Reanimator server is unreachable." next to the control that sent the request, in addition to the banner required by Requirement 10.6.
32. IF a Resurrection_Job stops at the Analyze step because the package is not found, THEN THE Progress_View and THE Report_View SHALL display a Stop_Notice that names the package and states that it was not found in the npm registry.
33. IF a Resurrection_Job stops at the Analyze step because the package has no testable exports, THEN THE Progress_View and THE Report_View SHALL display a Stop_Notice that states no testable exports were found.
34. IF a Resurrection_Job stops at the Patch step because the Original_Version is already a Dual_Package, THEN THE Progress_View and THE Report_View SHALL display a Stop_Notice that begins with "No patch applied" or "No patch needed" and states that the package already provides both entry points.
35. IF a Resurrection_Job stops for any other reason, THEN THE Report_View SHALL display a Stop_Notice that names the step that stopped and the reason.
36. WHEN the Equivalence_Report has stoppedAt set, THE Report_View SHALL display the Stop_Notice together with the Verdict and the Disclaimer. WHEN the stop is because the Original_Version is already a Dual_Package or is ESM-only, THE Dashboard (Progress_View, Report_View, and History_List) SHALL show "NO PATCH NEEDED" in a neutral, non-status color in place of "FAIL", SHALL draw the stopped stage, the stop block, and the Apparatus without crimson or a skull with the wording "No patch needed", and the Stop_Notice SHALL state that the Equivalence_Report records the Verdict as fail. The Equivalence_Report itself SHALL keep the Verdict `fail`.
37. THE Report_View SHALL provide a link back to the Graveyard and a link to start a new resurrection that shows the Graveyard with the Resurrect_Form focused.
38. THE Dashboard SHALL display the Disclaimer on every Report_View, including a Report_View restored from the local web server and a Report_View of a stopped job.
39. THE Dashboard SHALL display the Verdict "PASS" only for an Equivalence_Report whose Verdict is "pass", which Requirement 8.2 limits to reports with Functions_Compared of at least 1.
### Requirement 15: Dashboard Visual Design
**Priority:** Stretch
**User Story:** As a user, I want the Dashboard to look like a Victorian laboratory that brings dead packages back to life, with instruments that show the real state of each job, so that using Reanimator is memorable and I can read the evidence at a glance.
#### Acceptance Criteria
1. THE Dashboard SHALL present the Laboratory_Theme as an art-directed laboratory, and SHALL NOT use the layout of a generic admin template, including a row of KPI cards, a card grid of rounded tiles, or a donut chart.
2. THE Dashboard SHALL keep the page title, the navigation links of Requirement 10.2, and every behavior of Requirements 10 to 14 while it replaces the visual style of Requirement 10.1 with the Laboratory_Theme.
3. THE Dashboard stylesheet SHALL define these Design_Tokens as CSS custom properties: background base #0b0b0a, panel #141412, raised #1c1a16, brass #b08d57, brass dim #8a6a3b, brass highlight #d9b872, phosphor green #6dff9c, amber #d99a3a, crimson #a3202b, parchment #e6d8b5, and parchment panel #2a2418.
4. THE Dashboard SHALL give every Token_Pair that carries text a contrast ratio of at least 4.5:1 for normal text and at least 3:1 for large text, and SHALL give every Token_Pair that carries a border, a focus ring, or a meaningful graphic a contrast ratio of at least 3:1.
5. WHERE a Design_Token does not meet the contrast ratio of criterion 4 as text on its background, including crimson #a3202b on the dark backgrounds, THE Dashboard SHALL define an Accessible_Text_Variant, SHALL use only the Accessible_Text_Variant for text and meaningful strokes, and SHALL use the base token only for fills and decoration.
6. THE Dashboard SHALL draw body text and headings in parchment on the dark backgrounds, and SHALL draw dark ink on parchment panels.
7. THE Dashboard SHALL load every font from woff2 files under src/web/assets/fonts that are served by the local web server, and SHALL NOT load a font, script, style, or image from another origin.
8. THE Dashboard SHALL ship the SIL Open Font License text for each bundled font family in a license file next to the font files.
9. THE Dashboard SHALL set headings in Cormorant Garamond or IM Fell English, SHALL set package names, log text, and terminal output in JetBrains Mono, SHALL set body text in a highly readable font of at least 16 px with a line height of at least 1.5, and SHALL name system font fallbacks for every family.
10. THE Dashboard SHALL draw panels and controls with square or lightly chamfered corners with a border radius of at most 4 px, and SHALL frame panels with riveted brass borders.
11. THE Dashboard SHALL NOT use pill shapes, large rounded cards, CSS gradients, glassmorphism (blurred translucent backgrounds), or emoji, and SHALL remove the candle emoji and the radial-gradient fog of the earlier theme.
12. THE Component_Library SHALL provide the CSS classes and the DOM helper functions for panel, gauge, badge, button, table, and Log_View, and every Dashboard view SHALL be built from them.
13. THE DOM helper functions of the Component_Library SHALL set every value from data through textContent or an attribute setter and SHALL NOT use innerHTML, outerHTML, or insertAdjacentHTML.
14. THE Dashboard SHALL show the Assembly_Line in its header with the stations Analyze, Test, Patch, Prove, and Alive, and SHALL show for each of Analyze, Test, Patch, and Prove the status pending, running, succeeded, or failed as text, taken from the real step events through the progress reducer.
15. THE Alive_Station SHALL be lit when the Verdict is "pass", cracked and crimson when the Verdict is "fail", when a step failed, or when the job ended with an error, dim and sputtering when the Verdict is "inconclusive", and unlit while no job exists or no Verdict is known, and SHALL show its state as text in addition to its look.
16. WHEN a step changes status, THE Assembly_Line SHALL change the look of the stations and of the connector between them with a smooth transition within 1 second.
17. WHILE the viewport is narrower than 640 px, THE Assembly_Line SHALL stack its stations vertically.
18. THE Dashboard SHALL draw each Instrument as original SVG that the Dashboard builds itself, and SHALL NOT require any image file to show an Instrument.
19. THE Analyze Instrument SHALL show a brass microscope with a specimen slide that holds an Anatomy_Diagram with one part for each exported function of the package, SHALL mark each part as compared, excluded, or unprobed by shape and by text label in addition to color, and SHALL take the names and counts from the Equivalence_Report and the Behavior_Spec of the job.
20. THE Test Instrument SHALL show a Strip_Chart on an oscilloscope or ECG screen with one tick for each property of the Equivalence_Report, SHALL draw a pass tick and a fail tick with different shapes and positions in addition to color, and SHALL label the ticks with the function names.
21. THE Patch Instrument SHALL show a surgical table or stitching machine with a progress gauge whose value is a function of the Patch step status: 0 for pending, 0.5 for running, 1 for succeeded, and 0.5 shown as stopped for failed.
22. THE Prove Instrument SHALL show a Certificate with the Verdict text, the "Functions compared: N of M" coverage line, the Pinned_Seed, the Disclaimer, and the Report_Hash.
23. THE Dashboard SHALL compute the Report_Hash in the browser with crypto.subtle.digest SHA-256 over the exact bytes of the report.json download of the job, SHALL label it "SHA-256 of report.json", and SHALL state next to it that it is a hash of the report and not a digital signature.
24. IF the browser cannot compute the Report_Hash, THEN THE Certificate SHALL state that the hash is unavailable and SHALL NOT show a made-up value.
25. THE Apparatus SHALL be a central Tesla-coil figure whose Apparatus_State is a pure function of the real job state: dormant when no job exists, charging when a step before Prove is running or has finished and Prove has not started, discharging when Prove is running, alive when the Verdict is "pass", failed when the Verdict is "fail" or a step failed or the job ended with an error, and inconclusive when the Verdict is "inconclusive".
26. THE Apparatus SHALL show its Apparatus_State as text and as a data attribute, and SHALL draw each Apparatus_State with a different look as defined in the design.
27. THE Dashboard SHALL show the Job_History as a Ledger and as a Specimen_Shelf, using GET /api/jobs.
28. THE Specimen_Shelf SHALL show one jar for each Job_Summary, SHALL draw a jar with a green glow for a Verdict "pass", a cracked crimson jar for a Verdict "fail" or a status "error", an amber dim jar for a Verdict "inconclusive", and a warming jar for a running job, and SHALL label each jar with its Package_Spec and Verdict as text.
29. THE local web server SHALL include the Report_Totals in the Job_Summary of a finished job and SHALL set it to null for a job that is running or ended with an error.
30. THE Dashboard SHALL show the key numbers jobs, passes, failures, Functions_Compared, Cases, Mismatches, and Timeout_Cases as gauges on the Apparatus and the Instruments, as the totals row of the Ledger, and as the labels of the Specimen_Shelf, and SHALL NOT show them as a row of KPI cards.
31. THE Dashboard SHALL NOT draw a donut chart or an area chart, and SHALL draw any chart as a strip chart or in an engraved-plate style.
32. THE Dashboard SHALL compute every number it shows from real server data, SHALL NOT show mock, sample, or placeholder values, and SHALL show a "no data" state when data does not exist.
33. THE Log_View SHALL show Log_Events as monospace text with the time, the level, the step, and the message on each line, and SHALL render every value through textContent.
34. THE Log_View SHALL provide a filter by level and a filter by step, and SHALL show exactly the Log_Events that match both filters, in the order they were emitted.
35. WHILE the Log_View is scrolled to its newest line, THE Log_View SHALL keep the newest line visible when a new Log_Event arrives.
36. WHEN the job record states that Log_Events were dropped, THE Log_View SHALL show the number dropped.
37. THE Dashboard SHALL draw a subtle paper grain and a brushed-metal texture with SVG filters or with images under src/web/assets that are each smaller than 20 KiB, and SHALL draw textures behind text so that no texture lowers the contrast ratio of criterion 4.
38. WHERE the Plate_Manifest exists and is valid, THE Dashboard SHALL read it from src/web/assets/plates and SHALL show each listed Plate with its attribution next to the Instrument of its slot.
39. IF the Plate_Manifest is missing, is not valid JSON, or lists no valid Plate, THEN THE Dashboard SHALL show the hand-built SVG Instruments only and SHALL look complete.
40. THE Plate_Manifest SHALL list only public-domain Plates from the Wellcome Collection or the Biodiversity Heritage Library, and SHALL record for each Plate its source, source URL, creator, public-domain statement, and attribution text.
41. THE Dashboard SHALL drive every animation from real state through CSS classes or data attributes, including gauge needles, electrical arcs, vacuum-tube glow, and the transition between stages.
42. THE Dashboard SHALL show electrical arcs only while a Resurrection_Job is running, which is the Apparatus_State charging or discharging.
43. WHERE the user has set the Reduced_Motion_Preference, THE Dashboard SHALL run no animation or transition, and SHALL show the same state through the static look and the text.
44. THE Dashboard SHALL show an empty laboratory table when no scan result and no job exists, and SHALL keep the message "No dead packages were found." after a scan that flagged no package.
45. WHILE a manifest scan, a request to start a Resurrection_Job, or the loading of a report is in progress, THE Dashboard SHALL show a machine warming up with the busy texts of Requirement 14.26 and 14.27, and SHALL NOT show a spinner or any continuously rotating element.
46. IF the local web server is unreachable, a request fails, or the pipeline ends with an error, THEN THE Dashboard SHALL show a failed experiment with the plain-words message of Requirement 14.
47. THE Dashboard SHALL be usable on desktop (1024 px and wider), tablet (640 px to 1023 px), and mobile (narrower than 640 px, down to 320 px) without horizontal scrolling of the page.
48. THE Dashboard SHALL show a visible focus indicator with a contrast ratio of at least 3:1 on every focusable element.
49. THE Dashboard SHALL make every control reachable and operable with the keyboard in a logical order, and SHALL provide a skip link to the main content.
50. THE Dashboard SHALL give each SVG Instrument either aria-hidden with the same facts as adjacent text, or a text alternative that states the real values it shows.
51. THE local web server SHALL serve files of type .svg, .woff2, .png, .jpg, .webp, and .json from the assets folder of the web root with the content types image/svg+xml, font/woff2, image/png, image/jpeg, image/webp, and application/json, and SHALL return the file bytes unchanged.
52. THE local web server SHALL keep refusing any request path that resolves outside the web root, SHALL refuse a .json file outside the assets folder, and SHALL answer with status 404 for such a path.
53. THE build SHALL copy src/web/assets and everything under it into dist/web/assets.
54. THE Dashboard SHALL add no runtime npm dependency and SHALL use no front-end framework.
### Requirement 16: Pipeline Log Events
**Priority:** Stretch
**User Story:** As a user, I want a live log of what the pipeline actually did in each step, so that I can follow a job in detail and find out why it behaved the way it did.
#### Acceptance Criteria
1. THE Resurrection_Pipeline SHALL emit Log_Events through the existing onEvent callback, and the JobEvent type SHALL gain the variant { type: "log"; step; level; message; at }.
2. THE Resurrection_Pipeline SHALL emit a Log_Event for each of these real actions: the Original_Version was acquired (with its name and version), the exported functions were found (with Functions_Total), the Property_Tests were generated (with their count), the Patched_Version was written (with the number of files added, modified, and removed), the Original_Version determinism check excluded a function (with the function name and reason), each property was compared (with the Cases, Mismatches, and Timeout_Cases for the CJS_Entry_Point and for the ESM_Entry_Point), and the Verdict was computed.
3. THE Resurrection_Pipeline SHALL build every Log_Event message from real values of the job, and SHALL write each message as one line of at most 300 characters.
4. IF a step stops the Resurrection_Job, THEN THE Resurrection_Pipeline SHALL emit a Log_Event with level "error" for that step that states the reason before it emits the step event with status "failed".
5. THE Resurrection_Pipeline SHALL set the level to "error" for a failing property, a Verdict "fail", and a stop, to "warn" for an excluded function, a Verdict "inconclusive", and a patch that was not applied, and to "info" otherwise.
6. THE Log_Event SHALL be additive: removing every Log_Event from the events of a job SHALL leave exactly the events, with the same types, content, and order, that the Resurrection_Pipeline emitted before this requirement.
7. THE CLI SHALL ignore Log_Events, so that the standard output, the standard error, the --json output, and the exit codes of every command stay unchanged.
8. THE local web server SHALL give each Log_Event an SSE id and an "event: log" name, SHALL replay Log_Events to a reconnecting client with the same Last-Event-ID mechanism as step events, and SHALL end an event stream only after a done or error event.
9. THE progress reducer SHALL leave the step state, the verdict, and the error of its input unchanged when it receives a Log_Event.
10. THE JobRunner SHALL keep terminal-event detection, the one-running-job rule, the held done event, and the job status unchanged by Log_Events.
11. THE JobRunner SHALL store at most the Log_Cap of Log_Events for one job, counting a final Log_Event with level "warn" that states the cap was reached as the last one stored, SHALL drop every later Log_Event, and SHALL report the number dropped as logsDropped in the JobSnapshot.
12. THE JobRunner SHALL NOT drop a step event, a done event, or an error event because of the Log_Cap.
13. THE Dashboard SHALL receive Log_Events through the same event stream as step events, and SHALL show them in the Log_View.
14. THE addition of Log_Events SHALL leave every existing automated test passing without a change to its expectations, and SHALL be covered by new tests.
