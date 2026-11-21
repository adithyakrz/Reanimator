# Requirements Document

## Introduction

Reanimator is a TypeScript tool (Kiroween category: Resurrection) that brings abandoned open-source npm packages back to life. It has two capabilities. The Scanner reads a package.json or package-lock.json and flags dead or unmaintained dependencies using npm registry data. The Resurrection_Job runs four steps on a chosen package: Analyze (write a behavior spec), Test (generate fast-check property-based tests and input generators), Patch (apply one narrow modernization, such as CommonJS to dual ESM/CJS), and Prove (run identical pinned-seed random inputs through the Original_Version and the Patched_Version and compare results).

Random testing provides evidence of equivalence. It is not formal proof, and every report states this. Untrusted package code runs in a child process with timeouts. The first version supports npm only. The interface is a CLI first, followed by a dark Halloween web dashboard showing a graveyard of tombstones, a resurrection progress view, and a final equivalence report.

### Priority Legend

Each requirement carries a priority label directly under its heading. Implementation tasks are ordered MVP first, then Simple scanner, then Stretch dashboard.

- **MVP**: Core resurrection pipeline and CLI. Built first.
- **Simple**: Scanner functionality, kept deliberately simple. Built second.
- **Stretch**: Web dashboard. Built last.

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
- **Overall_Timeout**: The maximum time for one Sandbox execution, 30 seconds.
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
2. THE Sandbox SHALL terminate a child process that runs longer than the Overall_Timeout of 30 seconds.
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
