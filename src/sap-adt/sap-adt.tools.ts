import { Injectable } from '@nestjs/common';
import { SapAdtService } from './sap-adt.service';
import { LlmService } from '../llm/llm.service';

/**
 * Tool definitions for the LLM agent.
 * Each tool has a Groq-compatible JSON schema and an execute() method.
 */
@Injectable()
export class SapAdtTools {
  constructor(
    private adt: SapAdtService,
    private llm: LlmService,
  ) {}

  /** Returns all tool definitions in Groq tool_calling format */
  getToolDefinitions() {
    return [
      {
        type: 'function' as const,
        function: {
          name: 'sap_connect',
          description: 'Connect to SAP system and establish a session. Must be called first before any other SAP operation.',
          parameters: { type: 'object', properties: {}, required: [] },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_read_source',
          description: 'Read the ABAP source code of an object (program, class, function module, include, etc.)',
          parameters: {
            type: 'object',
            properties: {
              object_type: {
                type: 'string',
                description: 'ADT object type path. Examples: "programs/programs", "oo/classes", "functions/groups/{group_name}/fmodules", "includes"',
              },
              object_name: {
                type: 'string',
                description: 'Object name in uppercase. Example: "ZTEST_PROGRAM", "ZCL_MY_CLASS"',
              },
            },
            required: ['object_type', 'object_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_write_source',
          description: 'Write/update the ABAP source code of an existing object. Does NOT activate — call sap_activate after writing.',
          parameters: {
            type: 'object',
            properties: {
              object_type: { type: 'string', description: 'ADT object type path' },
              object_name: { type: 'string', description: 'Object name' },
              source_code: { type: 'string', description: 'Full new ABAP source code' },
            },
            required: ['object_type', 'object_name', 'source_code'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_activate',
          description: 'Activate an ABAP object after editing (equivalent to Ctrl+F3 in Eclipse).',
          parameters: {
            type: 'object',
            properties: {
              object_type: { type: 'string' },
              object_name: { type: 'string' },
            },
            required: ['object_type', 'object_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_search_objects',
          description: 'Search for ABAP objects by name pattern (like Ctrl+Shift+A quick open in Eclipse). Use * as wildcard.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Search pattern, e.g. "ZTEST*", "ZCL_HR*"' },
              max_results: { type: 'number', description: 'Maximum number of results (default 20)' },
            },
            required: ['query'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_get_package',
          description: 'List all objects in an ABAP package/development class.',
          parameters: {
            type: 'object',
            properties: {
              package_name: { type: 'string', description: 'Package name, e.g. "ZHCM_CUSTOM"' },
            },
            required: ['package_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_run_program',
          description: 'Execute an ABAP program on the server.',
          parameters: {
            type: 'object',
            properties: {
              program_name: { type: 'string', description: 'Program name' },
              variant: { type: 'string', description: 'Optional selection variant name' },
            },
            required: ['program_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_check_syntax',
          description: 'Run ABAP syntax check on an object and return any syntax errors.',
          parameters: {
            type: 'object',
            properties: {
              object_type: { type: 'string' },
              object_name: { type: 'string' },
            },
            required: ['object_type', 'object_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_get_short_dumps',
          description: 'Read ABAP runtime error short dumps from ST22.',
          parameters: {
            type: 'object',
            properties: {
              dump_id: { type: 'string', description: 'Optional specific dump ID. Leave empty to list recent dumps.' },
            },
            required: [],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_get_system_log',
          description: 'Read SAP system log (SM21) for recent entries.',
          parameters: {
            type: 'object',
            properties: {
              since_minutes: { type: 'number', description: 'How many minutes back to read (default 60)' },
            },
            required: [],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_get_object_properties',
          description: 'Get metadata/properties of an ABAP object (package, responsible, status, etc.).',
          parameters: {
            type: 'object',
            properties: {
              object_type: { type: 'string' },
              object_name: { type: 'string' },
            },
            required: ['object_type', 'object_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_run_unit_tests',
          description:
            'Run ABAP Unit tests (ABAP Unit Framework) for a class or program and return parsed results: pass/fail counts and failure messages.',
          parameters: {
            type: 'object',
            properties: {
              object_type: {
                type: 'string',
                description: 'ADT object type. Use "oo/classes" for classes, "programs/programs" for programs.',
              },
              object_name: {
                type: 'string',
                description: 'Object name, e.g. "ZCL_HR_UTILS" or "ZTEST_MY_CLASS"',
              },
            },
            required: ['object_type', 'object_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_generate_unit_tests',
          description:
            'Generate a complete ABAP Unit test class for an existing ABAP class. ' +
            'Reads the source of the target class, then generates a local test class ' +
            '(CLASS ltc_<name> DEFINITION FOR TESTING) or a separate global test class. ' +
            'Returns the generated ABAP source code ready to be written via sap_write_source.',
          parameters: {
            type: 'object',
            properties: {
              class_name: {
                type: 'string',
                description: 'Name of the class to generate tests for, e.g. "ZCL_HR_UTILS"',
              },
              test_strategy: {
                type: 'string',
                enum: ['local', 'global'],
                description:
                  '"local" = add local test class inside the same class (CLASS ltc_... FOR TESTING). ' +
                  '"global" = generate a separate global test class ZTEST_<name>. Default: local.',
              },
              focus_methods: {
                type: 'array',
                items: { type: 'string' },
                description: 'Optional list of specific method names to focus tests on.',
              },
            },
            required: ['class_name'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'sap_create_object',
          description:
            'Create a new ABAP object in the system (required before writing source to a brand-new object). ' +
            'Use this when generating a separate global test class that does not yet exist.',
          parameters: {
            type: 'object',
            properties: {
              object_type: {
                type: 'string',
                description: 'ADT object type, e.g. "oo/classes", "programs/programs"',
              },
              object_name: { type: 'string', description: 'New object name, e.g. "ZTEST_HR_UTILS"' },
              package_name: { type: 'string', description: 'Package to create the object in, e.g. "ZHCM_CUSTOM"' },
              description: { type: 'string', description: 'Short description of the object' },
              transport_request: {
                type: 'string',
                description: 'Optional transport request number, e.g. "S4DK900123"',
              },
            },
            required: ['object_type', 'object_name', 'package_name', 'description'],
          },
        },
      },
    ];
  }

  /** Execute a tool by name with given arguments. Returns string result. */
  async execute(toolName: string, args: Record<string, any>): Promise<string> {
    try {
      switch (toolName) {
        case 'sap_connect':
          return await this.adt.connect();

        case 'sap_read_source':
          return await this.adt.readSource(args.object_type, args.object_name);

        case 'sap_write_source':
          return await this.adt.writeSource(args.object_type, args.object_name, args.source_code);

        case 'sap_activate':
          return await this.adt.activateObject(args.object_type, args.object_name);

        case 'sap_search_objects':
          return await this.adt.searchObjects(args.query, args.max_results ?? 20);

        case 'sap_get_package':
          return await this.adt.getPackageContents(args.package_name);

        case 'sap_run_program':
          return await this.adt.runProgram(args.program_name, args.variant);

        case 'sap_check_syntax':
          return await this.adt.checkSyntax(args.object_type, args.object_name);

        case 'sap_get_short_dumps':
          return await this.adt.getShortDump(args.dump_id);

        case 'sap_get_system_log':
          return await this.adt.getSystemLog(args.since_minutes ?? 60);

        case 'sap_get_object_properties':
          return await this.adt.getObjectProperties(args.object_type, args.object_name);

        case 'sap_run_unit_tests':
          return await this.adt.runUnitTests(args.object_type, args.object_name);

        case 'sap_create_object':
          return await this.adt.createObject({
            objectType: args.object_type,
            objectName: args.object_name,
            packageName: args.package_name,
            description: args.description,
            transportRequest: args.transport_request,
          });

        case 'sap_generate_unit_tests':
          return await this.generateUnitTests(
            args.class_name,
            args.test_strategy ?? 'local',
            args.focus_methods ?? [],
          );

        default:
          return `Unknown tool: ${toolName}`;
      }
    } catch (err) {
      return `ERROR: ${err.message}`;
    }
  }

  /**
   * Generate ABAP Unit test code by:
   * 1. Reading the class source from SAP
   * 2. Sending it to LLM with a specialized ABAP Unit prompt
   * 3. Returning the generated test code
   */
  private async generateUnitTests(
    className: string,
    strategy: 'local' | 'global',
    focusMethods: string[],
  ): Promise<string> {
    const upper = className.toUpperCase();

    // Step 1: read the target class source
    let sourceCode: string;
    try {
      sourceCode = await this.adt.readSource('oo/classes', upper);
    } catch (err) {
      return `ERROR: Cannot read class ${upper}: ${err.message}`;
    }

    // Step 2: build generation prompt
    const focusPart = focusMethods.length > 0
      ? `Focus specifically on these methods: ${focusMethods.join(', ')}.`
      : 'Cover all public methods.';

    const strategyInstructions = strategy === 'local'
      ? `Generate LOCAL test classes that go in the "Test Classes" section of the same class ${upper}.
         Use: CLASS ltc_${upper.toLowerCase().replace('zcl_', '')} DEFINITION FOR TESTING
         INHERITING FROM cl_aunit_case FINAL.
         Do NOT include the outer CLASS ${upper} DEFINITION/IMPLEMENTATION — only the local test class.`
      : `Generate a GLOBAL test class named ZTEST_${upper.replace('ZCL_', '').replace('Z', '')}
         that inherits from CL_AUNIT_CASE.
         Include full CLASS DEFINITION and CLASS IMPLEMENTATION blocks.`;

    const prompt = `You are an expert ABAP developer. Generate complete, runnable ABAP Unit tests.

${strategyInstructions}

${focusPart}

Rules:
- Use CL_ABAP_UNIT_ASSERT for all assertions (assert_equals, assert_not_initial, assert_true, assert_false, assert_bound, fail)
- Each test method must have the RISK LEVEL HARMLESS DURATION SHORT annotations
- Use setup( ) and teardown( ) methods where appropriate
- Cover happy path AND edge cases (empty input, boundary values, exceptions)
- Use meaningful test method names: test_<method>_<scenario> pattern
- Add short inline comments explaining what each test verifies
- Do NOT use any RFC calls or database writes in tests — mock data with local variables
- Output ONLY valid ABAP code, no markdown fences, no explanations

Source code of ${upper}:
\`\`\`abap
${sourceCode.slice(0, 8000)}
\`\`\``;

    // Step 3: call LLM
    const response = await this.llm.chat([
      { role: 'system', content: 'You are an expert ABAP Unit test generator. Output only valid ABAP code.' },
      { role: 'user', content: prompt },
    ]);

    const generated = response.content?.trim() ?? '';

    // Strip markdown fences if LLM added them anyway
    const cleaned = generated
      .replace(/^```abap\n?/i, '')
      .replace(/^```\n?/i, '')
      .replace(/\n?```$/i, '')
      .trim();

    return `=== Generated ABAP Unit Tests for ${upper} (strategy: ${strategy}) ===\n\n${cleaned}`;
  }
}
