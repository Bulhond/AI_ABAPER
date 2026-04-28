import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import * as https from 'https';

/**
 * SAP ADT HTTP client with session management and CSRF handling.
 * Mimics what Eclipse ADT plugin does under the hood.
 */
@Injectable()
export class SapAdtService implements OnModuleInit {
  private readonly logger = new Logger(SapAdtService.name);
  private client: AxiosInstance;
  private csrfToken: string | null = null;
  private sessionCookie: string | null = null;
  private connected = false;

  constructor(private config: ConfigService) {}

  async onModuleInit() {
    this.initClient();
  }

  private initClient() {
    const host = this.config.get<string>('SAP_HOST');
    const user = this.config.get<string>('SAP_USERNAME');
    const pass = this.config.get<string>('SAP_PASSWORD');
    const client = this.config.get<string>('SAP_CLIENT', '100');
    const ignoreSSL = this.config.get<string>('SAP_IGNORE_SSL') === 'true';

    this.client = axios.create({
      baseURL: host,
      auth: { username: user, password: pass },
      headers: {
        'sap-client': client,
        'Accept': '*/*',
      },
      httpsAgent: new https.Agent({ rejectUnauthorized: !ignoreSSL }),
      timeout: 30000,
    });

    // Intercept requests to attach session cookie and CSRF token
    this.client.interceptors.request.use((cfg) => {
      if (this.sessionCookie) {
        cfg.headers['Cookie'] = this.sessionCookie;
      }
      if (this.csrfToken && ['post', 'put', 'delete', 'patch'].includes(cfg.method?.toLowerCase())) {
        cfg.headers['X-CSRF-Token'] = this.csrfToken;
      }
      return cfg;
    });

    // Intercept responses to capture session cookies
    this.client.interceptors.response.use((resp) => {
      const setCookie = resp.headers['set-cookie'];
      if (setCookie) {
        this.sessionCookie = setCookie.map((c: string) => c.split(';')[0]).join('; ');
      }
      return resp;
    });
  }

  /**
   * Authenticate to SAP ADT and fetch CSRF token.
   * Must be called before any write operations.
   */
  async connect(): Promise<string> {
    try {
      this.logger.log('Connecting to SAP ADT...');
      const resp = await this.client.get('/sap/bc/adt/discovery', {
        headers: {
          'X-CSRF-Token': 'Fetch',
          'Accept': 'application/atomsvc+xml, application/xml, */*',
        },
      });
      this.csrfToken = resp.headers['x-csrf-token'] || null;
      this.connected = true;
      this.logger.log(`Connected. CSRF token obtained: ${!!this.csrfToken}`);
      return `Connected to SAP. System: ${this.config.get('SAP_HOST')}, Client: ${this.config.get('SAP_CLIENT')}`;
    } catch (err) {
      const msg = `Failed to connect to SAP: ${err.response?.status} ${err.message}`;
      this.logger.error(msg);
      throw new Error(msg);
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** Refresh CSRF token (needed after expiry) */
  async refreshCsrf(): Promise<void> {
    const resp = await this.client.get('/sap/bc/adt/discovery', {
      headers: { 'X-CSRF-Token': 'Fetch' },
    });
    this.csrfToken = resp.headers['x-csrf-token'] || null;
  }

  // ─── RAW HTTP HELPERS ────────────────────────────────────────────────────────

  async get(path: string, params?: Record<string, any>): Promise<any> {
    const resp = await this.client.get(path, { params });
    return resp.data;
  }

  async post(path: string, data: any, headers?: Record<string, string>): Promise<any> {
    if (!this.csrfToken) await this.refreshCsrf();
    const resp = await this.client.post(path, data, { headers });
    return resp.data;
  }

  async put(path: string, data: any, headers?: Record<string, string>): Promise<any> {
    if (!this.csrfToken) await this.refreshCsrf();
    const resp = await this.client.put(path, data, { headers });
    return resp.data;
  }

  // ─── ADT CORE OPERATIONS ─────────────────────────────────────────────────────

  /**
   * Read source code of an ABAP object.
   * objectType: 'programs/programs' | 'classes/classes' | 'includes' | 'functions/groups' etc.
   * objectName: e.g. 'ZTEST_PROGRAM' or 'ZCL_MY_CLASS'
   */
  async readSource(objectType: string, objectName: string): Promise<string> {
    const upper = objectName.toUpperCase();
    const path = `/sap/bc/adt/${objectType}/${upper}/source/main`;
    try {
      const resp = await this.client.get(path, {
        headers: { Accept: 'text/plain' },
      });
      return resp.data as string;
    } catch (err) {
      throw new Error(`Cannot read ${objectType}/${objectName}: ${err.response?.status} ${err.message}`);
    }
  }

  /**
   * Write (update) source code of an ABAP object.
   */
  async writeSource(objectType: string, objectName: string, source: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = objectName.toUpperCase();
    const path = `/sap/bc/adt/${objectType}/${upper}/source/main`;
    try {
      await this.client.put(path, source, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-CSRF-Token': this.csrfToken,
        },
      });
      return `Source code of ${objectName} updated successfully.`;
    } catch (err) {
      throw new Error(`Cannot write ${objectType}/${objectName}: ${err.response?.status} ${err.message}`);
    }
  }

  /**
   * Activate an ABAP object (like pressing F3 in Eclipse).
   */
  async activateObject(objectType: string, objectName: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = objectName.toUpperCase();
    // Build activation XML body
    const adtcore = 'http://www.sap.com/adt/core';
    const body = `<?xml version="1.0" encoding="utf-8"?>
<adtcore:objectReferences xmlns:adtcore="${adtcore}">
  <adtcore:objectReference adtcore:uri="/sap/bc/adt/${objectType}/${upper}" adtcore:name="${upper}"/>
</adtcore:objectReferences>`;
    try {
      const resp = await this.client.post('/sap/bc/adt/activation', body, {
        headers: {
          'Content-Type': 'application/vnd.sap.adt.activation.request+xml; charset=utf-8',
          'X-CSRF-Token': this.csrfToken,
        },
      });
      return `${objectName} activated successfully.`;
    } catch (err) {
      const details = err.response?.data ? JSON.stringify(err.response.data).slice(0, 500) : err.message;
      throw new Error(`Activation failed for ${objectName}: ${details}`);
    }
  }

  /**
   * Get list of objects in a package.
   */
  async getPackageContents(packageName: string): Promise<string> {
    const upper = packageName.toUpperCase();
    try {
      const resp = await this.client.get(`/sap/bc/adt/repository/nodestructure`, {
        params: { parent_name: upper, parent_tech_name: upper, parent_type: 'DEVC/K' },
        headers: { Accept: 'application/vnd.sap.adt.repository.nodestructure.v3+xml' },
      });
      return resp.data;
    } catch (err) {
      throw new Error(`Cannot get package contents: ${err.message}`);
    }
  }

  /**
   * Run ABAP program via ADT console runner.
   */
  async runProgram(programName: string, variant?: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = programName.toUpperCase();
    const variantPart = variant ? `?variant=${variant.toUpperCase()}` : '';
    try {
      const resp = await this.client.post(
        `/sap/bc/adt/programs/programs/${upper}/runs${variantPart}`,
        '',
        {
          headers: {
            'Content-Type': 'application/xml',
            'X-CSRF-Token': this.csrfToken,
          },
        },
      );
      return `Program ${upper} started. Response: ${JSON.stringify(resp.data).slice(0, 500)}`;
    } catch (err) {
      throw new Error(`Cannot run program ${upper}: ${err.response?.status} ${err.message}`);
    }
  }

  /**
   * Search objects by name pattern (like Quick Open in Eclipse Ctrl+Shift+A).
   */
  async searchObjects(query: string, maxResults = 20): Promise<string> {
    try {
      const resp = await this.client.get('/sap/bc/adt/repository/informationsystem/search', {
        params: { operation: 'quickSearch', query: query.toUpperCase(), maxResults },
        headers: { Accept: 'application/xml' },
      });
      return resp.data;
    } catch (err) {
      throw new Error(`Search failed for "${query}": ${err.message}`);
    }
  }

  /**
   * Read ABAP runtime error (short dump) from ST22.
   */
  async getShortDump(dumpId?: string): Promise<string> {
    try {
      const path = dumpId
        ? `/sap/bc/adt/runtime/dumps/${dumpId}`
        : `/sap/bc/adt/runtime/dumps`;
      const resp = await this.client.get(path, {
        headers: { Accept: 'application/xml' },
      });
      return typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data, null, 2);
    } catch (err) {
      throw new Error(`Cannot read short dumps: ${err.message}`);
    }
  }

  /**
   * Read system log entries (SM21).
   */
  async getSystemLog(sinceMinutes = 60): Promise<string> {
    try {
      const resp = await this.client.get('/sap/bc/adt/system/logs', {
        params: { time: sinceMinutes },
        headers: { Accept: 'application/xml' },
      });
      return typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data, null, 2);
    } catch (err) {
      throw new Error(`Cannot read system log: ${err.message}`);
    }
  }

  /**
   * Execute ABAP code snippet via ADT ABAP Console (eval).
   * Uses the ADT eval/run endpoint for quick code execution.
   */
  async executeSnippet(abapCode: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    try {
      const body = `<?xml version="1.0" encoding="utf-8"?>
<run:runConfiguration xmlns:run="http://www.sap.com/adt/run">
  <run:programName/>
  <run:sourceCode><![CDATA[${abapCode}]]></run:sourceCode>
</run:runConfiguration>`;
      const resp = await this.client.post('/sap/bc/adt/abapunit/testruns', body, {
        headers: {
          'Content-Type': 'application/vnd.sap.adt.abapunit.testruns.config.v4+xml',
          'X-CSRF-Token': this.csrfToken,
        },
      });
      return typeof resp.data === 'string' ? resp.data.slice(0, 2000) : JSON.stringify(resp.data, null, 2).slice(0, 2000);
    } catch (err) {
      throw new Error(`Snippet execution failed: ${err.message}`);
    }
  }

  /**
   * Get object properties/metadata (like Properties view in Eclipse).
   */
  async getObjectProperties(objectType: string, objectName: string): Promise<string> {
    const upper = objectName.toUpperCase();
    try {
      const resp = await this.client.get(`/sap/bc/adt/${objectType}/${upper}`, {
        headers: { Accept: 'application/xml' },
      });
      return typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data, null, 2);
    } catch (err) {
      throw new Error(`Cannot get properties for ${objectType}/${objectName}: ${err.message}`);
    }
  }

  /**
   * Create a new ABAP object (class, program, etc.) via ADT.
   * Required before writing source to a brand-new object.
   */
  async createObject(params: {
    objectType: string;   // e.g. 'oo/classes'
    objectName: string;   // e.g. 'ZCL_TEST_MYCLASS'
    packageName: string;  // e.g. 'ZHCM_CUSTOM'
    description: string;
    transportRequest?: string;
  }): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = params.objectName.toUpperCase();
    const pkg = params.packageName.toUpperCase();

    // ADT create XML — same format Eclipse sends
    const body = `<?xml version="1.0" encoding="utf-8"?>
<adtcore:package xmlns:adtcore="http://www.sap.com/adt/core"
  xmlns:class="http://www.sap.com/adt/oo/classdefinition"
  adtcore:description="${params.description}"
  adtcore:name="${upper}"
  adtcore:packageName="${pkg}"
  adtcore:responsible="${this.config.get('SAP_USERNAME', '').toUpperCase()}"/>`;

    const url = `/sap/bc/adt/${params.objectType}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/vnd.sap.adt.oo.classdefinition.v2+xml; charset=utf-8',
      'X-CSRF-Token': this.csrfToken,
    };
    if (params.transportRequest) {
      headers['X-SAP-ADT-REQUESTREF'] = `/sap/bc/adt/cts/transportrequests/${params.transportRequest}`;
    }

    try {
      await this.client.post(url, body, { headers });
      return `Object ${upper} created in package ${pkg}.`;
    } catch (err) {
      // 409 = already exists — that's fine
      if (err.response?.status === 409) return `Object ${upper} already exists.`;
      throw new Error(`Cannot create ${upper}: ${err.response?.status} ${err.message}`);
    }
  }

  /**
   * Run ABAP Unit tests for an object via ADT.
   * Returns parsed results: passed/failed/skipped counts + failure details.
   */
  async runUnitTests(objectType: string, objectName: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = objectName.toUpperCase();

    // ADT unit test run request body
    const objectRef = `/sap/bc/adt/${objectType}/${upper}`;
    const body = `<?xml version="1.0" encoding="utf-8"?>
<aunit:run title="Agent Unit Test Run" xmlns:aunit="http://www.sap.com/adt/aunit">
  <aunit:options>
    <aunit:measurements type="none"/>
    <aunit:statements type="all"/>
    <aunit:alerts type="all"/>
  </aunit:options>
  <aunit:adtcore:objectSets xmlns:adtcore="http://www.sap.com/adt/core">
    <adtcore:objectSet kind="inclusive">
      <adtcore:adtobjects>
        <adtcore:adtobject adtcore:uri="${objectRef}" adtcore:type="${this.adtTypeCode(objectType)}"/>
      </adtcore:adtobjects>
    </adtcore:objectSet>
  </aunit:adtcore:objectSets>
</aunit:run>`;

    try {
      const resp = await this.client.post('/sap/bc/adt/abapunit/testruns', body, {
        headers: {
          'Content-Type': 'application/vnd.sap.adt.abapunit.testruns.config.v4+xml; charset=utf-8',
          'Accept': 'application/vnd.sap.adt.abapunit.testruns.result.v1+xml',
          'X-CSRF-Token': this.csrfToken,
        },
      });
      return this.parseUnitTestResult(resp.data);
    } catch (err) {
      if (err.response?.data) return this.parseUnitTestResult(err.response.data);
      throw new Error(`Unit test run failed: ${err.message}`);
    }
  }

  /** Map object type path to ADT type code */
  private adtTypeCode(objectType: string): string {
    const map: Record<string, string> = {
      'oo/classes': 'CLAS/OC',
      'programs/programs': 'PROG/P',
      'includes': 'PROG/I',
      'functions/groups': 'FUGR/F',
    };
    return map[objectType] ?? 'CLAS/OC';
  }

  /**
   * Parse ABAP Unit XML result into human-readable summary.
   */
  private parseUnitTestResult(xml: string): string {
    if (!xml || typeof xml !== 'string') {
      return JSON.stringify(xml, null, 2).slice(0, 2000);
    }

    // Count results
    const passedCount = (xml.match(/testcase[^>]*>/g) || []).length;
    const failureMatches = [...xml.matchAll(/<failure[^>]*message="([^"]*)"/g)];
    const errorMatches  = [...xml.matchAll(/<error[^>]*message="([^"]*)"/g)];
    const skippedCount  = (xml.match(/<skipped/g) || []).length;

    const failed = failureMatches.length + errorMatches.length;
    const passed = passedCount - failed - skippedCount;

    const lines: string[] = [
      `=== ABAP Unit Test Results ===`,
      `✅ Passed:  ${passed}`,
      `❌ Failed:  ${failed}`,
      `⏭ Skipped: ${skippedCount}`,
      `Total:     ${passedCount}`,
    ];

    if (failed > 0) {
      lines.push('\n--- Failures ---');
      // Extract test names and messages
      const testCaseMatches = [...xml.matchAll(/<testcase[^>]*name="([^"]*)"/g)];
      const classNameMatches = [...xml.matchAll(/<testsuite[^>]*name="([^"]*)"/g)];

      failureMatches.forEach((m, i) => {
        const testName = testCaseMatches[i]?.[1] ?? `Test ${i + 1}`;
        lines.push(`\n[FAIL] ${testName}`);
        lines.push(`  Message: ${m[1]}`);
      });

      errorMatches.forEach((m, i) => {
        const idx = failureMatches.length + i;
        const testName = testCaseMatches[idx]?.[1] ?? `Test ${idx + 1}`;
        lines.push(`\n[ERROR] ${testName}`);
        lines.push(`  Message: ${m[1]}`);
      });
    }

    return lines.join('\n');
  }

  /**
   * Run ABAP syntax check on source code.
   */
  async checkSyntax(objectType: string, objectName: string): Promise<string> {
    if (!this.csrfToken) await this.refreshCsrf();
    const upper = objectName.toUpperCase();
    try {
      const resp = await this.client.post(
        `/sap/bc/adt/${objectType}/${upper}/syntaxchecker`,
        '',
        {
          headers: { 'X-CSRF-Token': this.csrfToken, Accept: 'application/xml' },
        },
      );
      return typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data, null, 2);
    } catch (err) {
      // 200 with messages = syntax errors found
      if (err.response?.data) return JSON.stringify(err.response.data, null, 2);
      throw new Error(`Syntax check failed: ${err.message}`);
    }
  }
}
