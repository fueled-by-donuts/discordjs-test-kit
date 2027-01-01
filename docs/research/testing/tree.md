# Paper trees on testing

Made 2026-12-31 from OpenAlex citations. What the kit takes from them is in [context.md](context.md).
Each line: the paper, and whether it cites the one above it or is cited by it.

## Mocks and the real service

28 papers, by layer: 1, 10, 10, 6, 1.

- [Mock objects for testing java systems](https://doi.org/10.1007/s10664-018-9663-0), 2018
  - [Mock objects: a case study in industry](https://doi.org/10.1145/3592813.3592930), 2023 (cites it)
  - [To Mock or Not to Mock? An Empirical Study on Mocking Practices](https://doi.org/10.1109/msr.2017.61), 2017 (cited by it)
    - [Endo-testing: unit testing with mock objects](https://openalex.org/W1499546067), 2001 (cited by it)
      - [An empirical study of testing file-system-dependent software with mock objects](https://doi.org/10.1109/iwast.2009.5069054), 2009 (cites it)
      - [Testing object-oriented programs using dynamic aspects and non-determinism](https://doi.org/10.1145/1890692.1890695), 2010 (cites it)
    - [To Mock or Not to Mock: Divergence in Mocking Practices Between LLM and Developers](https://doi.org/10.1109/icse-companion66252.2025.00077), 2025 (cites it)
    - [Mock Objects in Software Testing: An Analysis of Usage in Open-Source Projects](https://doi.org/10.1145/3629479.3629510), 2023 (cites it)
  - [An Empirical Study on the Usage of Mocking Frameworks in Software Testing](https://doi.org/10.1109/qsic.2014.19), 2014 (cited by it)
    - [Mock object creation for test factoring](https://doi.org/10.1145/996821.996838), 2004 (cited by it)
    - [Contract-Based Mocking for Services-Oriented Development](https://doi.org/10.1145/2987491.2987534), 2016 (cites it)
      - [Exploring Mocking Techniques for Managing External Dependencies in Service-Based Systems: A Mapping Study](https://doi.org/10.1145/3793654.3793750), 2026 (cites it)
      - [An empirical study on the usage of mocking frameworks in Apache software foundation](https://doi.org/10.1007/s10664-023-10410-y), 2024 (cites it)
        - [Automated Detection and Refactoring of Mock Clones in Java Projects](https://doi.org/10.1109/icse-companion66252.2025.00035), 2025 (cites it)
      - [Declarative mocking](https://doi.org/10.1145/2483760.2483790), 2013 (cited by it)
    - [RICK: Generating Mocks from Production Data](https://doi.org/10.1109/icst57152.2023.00051), 2023 (cites it)
    - [MockDetector: Detecting and tracking mock objects in unit tests](https://openalex.org/W3201160825), 2021 (cites it)
  - [Assessing Mock Classes: An Empirical Study](https://doi.org/10.1109/icsme46990.2020.00050), 2020 (cites it)
  - [Mock roles, not objects](https://doi.org/10.1145/1028664.1028765), 2004 (cited by it)
  - [MockSniffer](https://doi.org/10.1145/3324884.3416539), 2020 (cites it)
    - [AUTOMOCK: Automated Synthesis of a Mock Environment for Test Case Generation](https://doi.org/10.4230/dagsemproc.10111.3), 2010 (cited by it)
    - [Mock-object generation with behavior](https://doi.org/10.1109/ase.2006.51), 2006 (cited by it)
  - [Mock Clones in the Wild: An Empirical Investigation Across Six Open-Source Projects](https://doi.org/10.1109/apsec66846.2025.00046), 2025 (cites it)
  - [Mimicking Production Behavior With Generated Mocks](https://doi.org/10.1109/tse.2024.3458448), 2024 (cites it)
    - [Mock objects](https://doi.org/10.1109/ms.2002.1003449), 2002 (cited by it)
      - [Automatically Resolving Mismatched Invocations on Test Doubles in Test Suites](https://doi.org/10.1109/icst69053.2026.00027), 2026 (cites it)
  - [Understanding and Characterizing Mock Assertions in Unit Tests](https://doi.org/10.1145/3715741), 2025 (cites it)
  - [JMocker](https://doi.org/10.1145/3510454.3516836), 2022 (cites it)

## Making each remote call fail

22 papers, by layer: 1, 6, 5, 5, 5.

- [Service-Level Fault Injection Testing](https://doi.org/10.1145/3472883.3487005), 2021
  - [FastFI: Enhancing API Call-Site Robustness in Microservice-Based Systems with Fault Injection](https://doi.org/10.1145/3813806), 2026 (cites it)
    - [Fuzzing API Error Handling Behaviors using Coverage Guided Fault Injection](https://doi.org/10.1145/3634737.3637650), 2024 (cited by it)
      - [LFI: A practical and general library-level fault injector](https://doi.org/10.1109/dsn.2009.5270313), 2009 (cited by it)
        - [Finding fault with fault injection: an empirical exploration of distortion in fault injection experiments](https://doi.org/10.1007/s11219-014-9261-3), 2014 (cites it)
        - [Efficient Reproduction of Fault-Induced Failures in Distributed Systems with Feedback-Driven Fault Injection](https://doi.org/10.1145/3694715.3695979), 2024 (cites it)
      - [Testing of java web services for robustness](https://doi.org/10.1145/1007512.1007516), 2004 (cited by it)
        - [An Automated Approach for Fault Injection Testing of BPEL Orchestrations](https://doi.org/10.1007/978-3-642-39179-8_8), 2013 (cites it)
        - [Efficient Testing of Recovery Code Using Fault Injection](https://doi.org/10.1145/2063509.2063511), 2011 (cites it)
      - [Amplifying tests to validate exception handling code](https://doi.org/10.1109/icse.2012.6227157), 2012 (cited by it)
  - [Enhancing Fault Injection Testing of Service Systems via Fault-Tolerance Bottleneck](https://doi.org/10.1109/tse.2023.3285357), 2023 (cites it)
  - [MicroFI: Non-Intrusive and Prioritized Request-Level Fault Injection for Microservice Applications](https://doi.org/10.1109/tdsc.2024.3363902), 2024 (cites it)
  - [A Systematic Literature Review on Fault Injection Testing of Microservice Systems](https://doi.org/10.1109/tsc.2025.3621564), 2025 (cites it)
    - [Learning-Based Testing of Distributed Microservice Architectures: Correctness and Fault Injection](https://doi.org/10.1007/978-3-662-49224-6_1), 2015 (cited by it)
  - [Programmable Fault Injection Testbeds for Complex SOA](https://doi.org/10.1007/978-3-642-17358-5_28), 2010 (cited by it)
    - [faultInjector: A Tool for Injection of Faults in Synchronous WS-BPEL Processes](https://doi.org/10.1109/ecbs-eerc.2011.23), 2011 (cites it)
      - [Determining the dependability of Service-Oriented Architectures](https://doi.org/10.1504/ijspm.2007.014718), 2007 (cited by it)
      - [A formal approach for specification and verification of fault injection process](https://doi.org/10.1145/1655925.1656086), 2009 (cited by it)
        - [A Fault Injection Tool for Testing Web Services Composition](https://doi.org/10.1007/978-3-642-15585-7_13), 2010 (cites it)
    - [A Programmble Fault Injection Testbed Generator for SOA](https://doi.org/10.1007/978-3-642-17358-5_72), 2010 (cites it)
  - [Automating Failure Testing Research at Internet Scale](https://doi.org/10.1145/2987550.2987555), 2016 (cited by it)
    - [Abstracting the geniuses away from failure testing](https://doi.org/10.1145/3152483), 2017 (cites it)

## Random action sequences checked against a model

22 papers, by layer: 1, 6, 5, 5, 5.

- [Testing telecoms software with quviq QuickCheck](https://doi.org/10.1145/1159789.1159792), 2006
  - [QuickCheck](https://doi.org/10.1145/1988042.1988046), 2011 (cited by it)
    - [Effective random testing of concurrent programs](https://doi.org/10.1145/1321631.1321679), 2007 (cites it)
    - [Testing monadic code with QuickCheck](https://doi.org/10.1145/581690.581696), 2002 (cites it)
      - [Lightweight verification of functional programs](https://openalex.org/W2160798394), 2013 (cites it)
        - [Testing Concurrent Java Programs using Randomized Scheduling](<https://doi.org/10.1016/s1571-0661(04)80582-6>), 2002 (cited by it)
      - [Random testing for higher-order, stateful programs](https://doi.org/10.1145/1869459.1869505), 2010 (cites it)
      - [Testing and Tracing Lazy Functional Programs Using QuickCheck and Hat](https://doi.org/10.1007/978-3-540-44833-4_3), 2003 (cites it)
    - [Smallcheck and lazy smallcheck](https://doi.org/10.1145/1411286.1411292), 2008 (cites it)
      - [Testing noninterference, quickly](https://doi.org/10.1145/2500365.2500574), 2013 (cites it)
        - [Testing noninterference, quickly](https://doi.org/10.1017/s0956796816000058), 2016 (cites it)
        - [Coverage guided, property based testing](https://doi.org/10.1145/3360607), 2019 (cites it)
        - [Failing Faster: Overlapping Patterns for Property-Based Testing](https://doi.org/10.1007/978-3-319-51676-9_7), 2016 (cites it)
        - [Model-Based Shrinking for State-Based Testing](https://doi.org/10.1007/978-3-642-45340-3_7), 2013 (cites it)
  - [QuickCheck](https://doi.org/10.1145/351240.351266), 2000 (cited by it)
  - [Software Testing with QuickCheck](https://doi.org/10.1007/978-3-642-17685-2_6), 2010 (cites it)
    - [Specification-based testing with QuickCheck](https://doi.org/10.1007/978-1-349-91518-7_2), 2003 (cited by it)
  - [Experiences with QuickCheck: Testing the Hard Stuff and Staying Sane](https://doi.org/10.1007/978-3-319-30936-1_9), 2016 (cites it)
    - [QuickCheck: a lightweight tool for random testing of Haskell programs](https://doi.org/10.1145/357766.351266), 2000 (cited by it)
      - [Improved semantics and implementation through property-based testing with QuickCheck](https://doi.org/10.1145/2593501.2593509), 2014 (cites it)
  - [Makina: a new QuickCheck state machine library](https://doi.org/10.1145/3471871.3472964), 2021 (cites it)
  - [Linking unit tests and properties](https://doi.org/10.1145/2804295.2804298), 2015 (cites it)

## Event order and flaky tests in Node.js

28 papers, by layer: 1, 5, 11, 11. Incomplete: the search was still growing when this was saved.

- [Characterizing Flaky Tests in Node.js Applications](https://doi.org/10.1109/ase56229.2023.00025), 2023
  - [NodeRacer: Event Race Detection for Node.js Applications](https://doi.org/10.1109/icst46399.2020.00022), 2020 (cited by it)
    - [Semantics of asynchronous JavaScript](https://doi.org/10.1145/3133841.3133846), 2017 (cited by it)
      - [Repairing Event Race Errors by Controlling Nondeterminism](https://doi.org/10.1109/icse.2017.34), 2017 (cited by it)
      - [Static analysis of event-driven Node.js JavaScript applications](https://doi.org/10.1145/2814270.2814272), 2015 (cited by it)
      - [A concurrency model for JavaScript with cooperative cancellation](https://doi.org/10.1145/3486608.3486911), 2021 (cites it)
      - [Detecting JavaScript races that matter](https://doi.org/10.1145/2786805.2786820), 2015 (cited by it)
    - [Race detection for web applications](https://doi.org/10.1145/2254064.2254095), 2012 (cited by it)
      - [I Know It When I See It](https://doi.org/10.1145/2617548.2617549), 2014 (cites it)
      - [I Know It When I See It: Observable Races in JavaScript Applications (Position paper)](https://openalex.org/W2463397896), 2014 (cites it)
      - [Characterizing and taming non-deterministic bugs in Javascript applications](https://doi.org/10.1109/ase.2017.8115720), 2017 (cites it)
      - [Practical initialization race detection for JavaScript web applications](https://doi.org/10.1145/3133890), 2017 (cites it)
    - [Reasoning about the Node.js Event Loop using Async Graphs](https://doi.org/10.1109/cgo.2019.8661173), 2019 (cited by it)
      - [Domino: understanding wide-area, asynchronous event causality in web applications](https://doi.org/10.1145/2806777.2806940), 2015 (cited by it)
      - [Statically locating web application bugs caused by asynchronous calls](https://doi.org/10.1145/1963405.1963517), 2011 (cited by it)
    - [A comprehensive study on real world concurrency bugs in Node.js](https://doi.org/10.1109/ase.2017.8115663), 2017 (cited by it)
    - [Detecting Concurrency Errors in Client-Side Java Script Web Applications](https://doi.org/10.1109/icst.2014.17), 2014 (cited by it)
    - [NodeRT: Detecting Races in Node.js Applications Practically](https://doi.org/10.1145/3597926.3598139), 2023 (cites it)
    - [Practical AJAX race detection for JavaScript web applications](https://doi.org/10.1145/3236024.3236038), 2018 (cited by it)
    - [Detecting and Evaluating Order-Dependent Flaky Tests in JavaScript](https://doi.org/10.1109/icst62969.2025.10988962), 2025 (cites it)
      - [FlakeSync: Automatically Repairing Async Flaky Tests](https://doi.org/10.1145/3597503.3639115), 2024 (cited by it)
  - [An Empirical Study of Flaky Tests in JavaScript](https://doi.org/10.1109/icsme55016.2022.00011), 2022 (cited by it)
    - [Non-Flaky and Nearly Optimal Time-Based Treatment of Asynchronous Wait Web Tests](https://doi.org/10.1145/3695989), 2024 (cites it)
    - [Flaky Test Detection Based on Adaptive Latest Position Execution for Concurrent Android Applications](https://doi.org/10.1142/s0218194024500232), 2024 (cites it)
  - [Detecting Atomicity Violations for Event-Driven Node.js Applications](https://doi.org/10.1109/icse.2019.00073), 2019 (cited by it)
  - [Race Detection for Event-Driven Node.js Applications](https://doi.org/10.1109/ase51524.2021.9678814), 2021 (cited by it)
  - [A study on the lifecycle of flaky tests](https://doi.org/10.1145/3377811.3381749), 2020 (cited by it)
    - [WEFix: Intelligent Automatic Generation of Explicit Waits for Efficient Web End-to-End Flaky Tests](https://doi.org/10.1145/3589334.3645628), 2024 (cites it)
