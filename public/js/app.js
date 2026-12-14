/* ERP Consultant Copilot – browser app.
   Sections: constants & helpers, seed data, retrieval engine, views, chat engine,
   roles & admin console, SQL database chat, server API integration. */
(function () {
  'use strict';

  /* =================== Constants =================== */
  const STORE = 'erp-copilot-v2',
    SESSION_KEY = 'erp-copilot-session';
  const DEMO = { email: 'consultant@demo.com', password: 'Test@123' };
  const SOURCES = ['Zoho Books', 'QuickBooks Online', 'Tally ERP', 'Xero', 'SAP Business One'];
  const TARGETS = ['NetSuite', 'Microsoft Dynamics 365', 'Sage Intacct'];
  const COLORS = [
    { id: 'cyan', hex: '#22b8a0', label: 'Teal' },
    { id: 'violet', hex: '#8b7cff', label: 'Violet' },
    { id: 'lime', hex: '#7cb83a', label: 'Lime' },
    { id: 'amber', hex: '#e89a2c', label: 'Amber' },
    { id: 'rose', hex: '#e8608a', label: 'Rose' },
    { id: 'sky', hex: '#4a9eff', label: 'Sky' },
  ];
  const ACCENTS = [
    { id: 'cyan', hex: '#3ee6c4', label: 'Teal' },
    { id: 'violet', hex: '#a594ff', label: 'Violet' },
    { id: 'lime', hex: '#b6f15a', label: 'Lime' },
    { id: 'amber', hex: '#ffbd59', label: 'Amber' },
    { id: 'rose', hex: '#ff7aa2', label: 'Rose' },
  ];
  // Text files are stored as they are; PDF, Word and Excel files have their text extracted in the browser.
  const TEXT_EXT = ['txt', 'csv', 'md', 'json'],
    DOC_EXT = ['pdf', 'docx', 'xlsx'];
  const ALLOWED_EXT = TEXT_EXT.concat(DOC_EXT);
  const ACCEPT = ALLOWED_EXT.map((e) => '.' + e).join(',');
  const EXT_LIST = '.txt, .csv, .md, .json, .pdf, .docx or .xlsx';
  // Size limits: 1 MB for text files, 10 MB for PDF, Word and Excel files.
  const MAX_DOC_FILE = 10 * 1024 * 1024;
  const fmtLimit = (b) => Math.round(b / 1048576) + ' MB';
  const MAX_FILE = 1024 * 1024,
    MAX_MSG = 2000,
    MAX_DOCS = 25;
  const PROMPT_CATS = ['Mapping', 'Process', 'Reporting', 'Testing'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const COMMANDS = [
    { cmd: '/summarize', args: '<document>', desc: 'Summarize a document' },
    { cmd: '/map', args: '<account name>', desc: 'Suggest a target account' },
    { cmd: '/health', args: '[document]', desc: 'Check a mapping file for gaps' },
    { cmd: '/checklist', args: '<document>', desc: 'Turn an SOP into a checklist' },
    { cmd: '/docs', args: '', desc: 'List documents in scope' },
    { cmd: '/sql', args: '<query>', desc: 'Query the company database (Chat mode)' },
    { cmd: '/tables', args: '', desc: 'List database tables (Chat mode)' },
    { cmd: '/schema', args: '<table>', desc: 'Show a table’s columns (Chat mode)' },
    { cmd: '/help', args: '', desc: 'Show what I can do' },
    { cmd: '/clear', args: '', desc: 'Start a new chat' },
  ];
  const STOP = new Set(
    'a an the is are was were be been to of and or in on for with how what whats which who whom does do did this that these those client clients our we it its as by at from me my i you your can could please tell about there here should would will any all show give'.split(
      ' ',
    ),
  );
  const DAY = 864e5;

  /* =================== Helpers =================== */
  const $ = (s) => document.querySelector(s);
  const uid = (p) => p + Math.random().toString(36).slice(2, 9);
  const esc = (s) =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const plural = (n, w, p) => n + ' ' + (n === 1 ? w : p || w + 's');
  const utf8Length = (value) => {
    let bytes = 0;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code < 0x80) bytes++;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
        } else bytes += 3;
      } else bytes += 3;
    }
    return bytes;
  };
  const now = () => Date.now();
  const extOf = (n) => {
    const i = String(n).lastIndexOf('.');
    return i < 0 ? '' : n.slice(i + 1).toLowerCase();
  };
  const fmtSize = (b) =>
    b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(2) + ' MB';
  // Date and time, e.g. "Dec 14, 5:47 PM"; dates from another year add the year ("Dec 31, 2025, 11:59 PM").
  const fmtDate = (t) =>
    new Date(t).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: new Date(t).getFullYear() !== new Date(now()).getFullYear() ? 'numeric' : undefined,
      hour: 'numeric',
      minute: '2-digit',
    });
  function fmtAgo(t) {
    const d = now() - t;
    if (d < 6e4) return 'Just now';
    if (d < 36e5) return Math.floor(d / 6e4) + ' min ago';
    if (d < DAY) return Math.floor(d / 36e5) + ' h ago';
    if (d < 7 * DAY) return Math.floor(d / DAY) + ' d ago';
    // Dates from another year show the year, e.g. "27 Nov 2025".
    const dt = new Date(t);
    if (dt.getFullYear() !== new Date(now()).getFullYear()) return fmtDay(t);
    return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  // Full date with the year, e.g. "27 Nov 2025".
  function fmtDay(t) {
    const dt = new Date(t);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return dt.getDate() + ' ' + mon[dt.getMonth()] + ' ' + dt.getFullYear();
  }
  const initials = (s) =>
    String(s || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || '?';
  const colorHex = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;
  const clip = (s, n) => {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  };

  const IC = {
    plus: 'M12 5v14M5 12h14',
    search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4',
    sidebar: 'M4 5h16v14H4zM9 5v14',
    left: 'M15 6l-6 6 6 6',
    right: 'M9 6l6 6-6 6',
    chev: 'M6 9l6 6 6-6',
    bot: 'M8 9h8a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3zM12 5v4M9.5 14v.5M14.5 14v.5',
    book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10',
    spark:
      'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8L16.5 18.5l1.8-.7z',
    clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2',
    library: 'M5 4h4v16H5zM10 4h4v16h-4zM15.5 5l3.8 1-3.5 14-3.8-1',
    sliders: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
    filter: 'M4 6h16M7 12h10M10 18h4',
    mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    stop: 'M7 7h10v10H7z',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
    speaker: 'M5 10h3l4-4v12l-4-4H5zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
    thumb: 'M7 11v9H4v-9zM7 11l4-7a2 2 0 0 1 2 2v4h5a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
    trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
    x: 'M6 6l12 12M18 6L6 18',
    upload: 'M12 16V4M7 9l5-5 5 5M5 20h14',
    file: 'M7 3h7l5 5v13H7zM14 3v5h5',
    sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
    moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z',
    ghost: 'M6 20V10a6 6 0 0 1 12 0v10l-2-1.5L14 20l-2-1.5L10 20l-2-1.5zM10 11v.5M14 11v.5',
    download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
    check: 'M5 12l4 4 10-10',
    star: 'M12 4l2.4 5 5.6.6-4.2 3.8 1.2 5.6L12 16.2 7 19l1.2-5.6L4 9.6 9.6 9z',
    more: 'M6 12h.01M12 12h.01M18 12h.01',
    logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
    wand: 'M4 20L15 9M13 4v2M18 9h2M16.5 5.5l1-1M18 13l1 1M12 7l2 2',
    swap: 'M4 7h12M12 3l4 4-4 4M20 17H8M12 13l-4 4 4 4',
    shield: 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6zM9 12l2 2 4-4',
    list: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
    chart: 'M4 20V10M10 20V4M16 20v-7M2 20h20',
    keyboard: 'M3 7h18v10H3zM7 11v.5M11 11v.5M15 11v.5M8 14h8',
    globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    doc: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
    duplicate: 'M8 8h11v11H8zM5 16V5h11',
    user: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 20a8 8 0 0 1 16 0',
    info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5M12 8v.5',
    play: 'M8 5l11 7-11 7z',
    pause: 'M8 5v14M16 5v14',
    panel: 'M4 5h16v14H4zM14 5v14M16.5 9h1.5M16.5 12h1.5',
    table: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
    line: 'M3 17l5-6 4 3 5-7 4 4M3 21h18',
  };
  function icon(n, cls) {
    return (
      '<svg class="ic ' +
      (cls || '') +
      '" viewBox="0 0 24 24" aria-hidden="true"><path class="' +
      (n === 'star' ? 'fillable' : '') +
      '" d="' +
      IC[n] +
      '"/></svg>'
    );
  }
  let logoN = 0;
  function logoSvg(cls) {
    const id = 'lg' + ++logoN;
    return (
      '<svg class="' +
      (cls || '') +
      '" viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="' +
      id +
      '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--accent)"/><stop offset="1" style="stop-color:var(--accent-2)"/></linearGradient></defs><path class="outline" d="M20 3l14.7 8.5v17L20 37 5.3 28.5v-17z" fill="none" stroke="url(#' +
      id +
      ')" stroke-width="2.6" stroke-linejoin="round"/><path d="M20 10.5v5M28.2 24.8l-4.3-2.5M11.8 24.8l4.3-2.5" stroke="url(#' +
      id +
      ')" stroke-width="2.2" stroke-linecap="round"/><circle cx="20" cy="20" r="4.6" fill="url(#' +
      id +
      ')"/></svg>'
    );
  }
  function avatar(a, size) {
    return (
      '<span class="avatar ' +
      (size || '') +
      '" style="--c:' +
      colorHex(a && a.color) +
      '" aria-hidden="true">' +
      esc(initials(a ? a.client : '?')) +
      '</span>'
    );
  }

  /* Markdown-lite renderer (input is escaped first) */
  function md(src) {
    const inline = (s) =>
      esc(s)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\[([^\]\n]+?\.(?:csv|md|txt|json))\]/g, '<span class="cite-inline">$1</span>')
        // *italic*, outside code spans. "SELECT * FROM" and "a*b" are left alone.
        .split(/(<code>[\s\S]*?<\/code>)/)
        .map((part, i) =>
          i % 2 ? part : part.replace(/(^|[^*\w])\*(?![\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>'),
        )
        .join('');
    const lines = String(src || '').split('\n');
    let out = '',
      list = false,
      table = [];
    const closeList = () => {
      if (list) {
        out += '</ul>';
        list = false;
      }
    };
    const flush = () => {
      if (!table.length) return;
      const rows = table
        .filter((r) => !/^\|[\s:\-|]+\|?$/.test(r))
        .map((r) =>
          r
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((c) => c.trim()),
        );
      if (rows.length) {
        out +=
          '<table><thead><tr>' +
          rows[0].map((c) => '<th>' + inline(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows
            .slice(1)
            .map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>')
            .join('') +
          '</tbody></table>';
      }
      table = [];
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (line.trim().startsWith('|')) {
        closeList();
        table.push(line.trim());
        continue;
      }
      flush();
      const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
      if (li) {
        if (!list) {
          out += '<ul>';
          list = true;
        }
        out += '<li>' + inline(li[1]) + '</li>';
        continue;
      }
      closeList();
      if (!line.trim()) continue;
      const h = line.match(/^#{1,4}\s+(.*)$/);
      out += h ? '<p class="md-h">' + inline(h[1]) + '</p>' : '<p>' + inline(line) + '</p>';
    }
    closeList();
    flush();
    return out;
  }
  const plain = (s) =>
    String(s || '')
      .replace(/\*\*|`/g, '')
      .replace(/^\|.*$/gm, '')
      .replace(/^\s*[-*]\s+/gm, '• ');

  /* =================== Seed data =================== */
  function defaultSettings() {
    return {
      theme: 'system',
      accent: 'cyan',
      font: 'md',
      reduceMotion: false,
      enterToSend: true,
      streamSpeed: 'normal',
      defaultModel: 'local',
      effort: 'medium',
      showCitations: true,
      showGrounding: true,
      displayName: 'Demo Consultant',
      org: 'Demo Org',
      sidebarCollapsed: false,
      sections: { pinned: true, chats: true },
    };
  }
  function seedAgents() {
    const t = now();
    return [
      {
        id: 'acme',
        name: 'Acme Manufacturing Copilot',
        client: 'Acme Manufacturing',
        source: 'Zoho Books',
        target: 'NetSuite',
        color: 'cyan',
        description: 'US parent with an India subsidiary; intercompany, GST and vendor bill approvals.',
        instructions:
          'Answer only from Acme project documents. Mention the subsidiary when an answer differs between US Parent and India Sub. Quote account numbers and tax codes exactly.',
        tone: 'concise',
        creativity: 20,
        kbOnly: true,
        citations: true,
        followups: true,
        pinned: true,
        createdAt: t - 5 * DAY,
        starters: [
          'How does this client handle intercompany transfers?',
          'What’s the mapping for Zoho tax codes to NetSuite?',
          'Who approves vendor bills above 50,000 USD?',
          'Which NetSuite account is used for petty cash?',
        ],
      },
      {
        id: 'globex',
        name: 'Globex Retail Copilot',
        client: 'Globex Retail',
        source: 'QuickBooks Online',
        target: 'NetSuite',
        color: 'violet',
        description: 'Customer and item master data migration for a retail chain.',
        instructions: 'Focus on customer and item master data. List every transform rule that applies to a field.',
        tone: 'detailed',
        creativity: 35,
        kbOnly: true,
        citations: true,
        followups: true,
        pinned: false,
        createdAt: t - 3 * DAY,
        starters: [
          'How is Customer Type mapped?',
          'What happens to the Display Name field?',
          'How are billing addresses migrated?',
        ],
      },
      {
        id: 'initech',
        name: 'Initech Services Copilot',
        client: 'Initech Services',
        source: 'Tally ERP',
        target: 'NetSuite',
        color: 'amber',
        description: 'Professional services firm, discovery phase. No documents yet.',
        instructions: 'Answer from Initech documents once they are uploaded. Say clearly when nothing is available.',
        tone: 'concise',
        creativity: 20,
        kbOnly: true,
        citations: true,
        followups: true,
        pinned: false,
        createdAt: t - 1 * DAY,
        starters: ['What does the chart of accounts look like?', 'Summarize the approval process'],
      },
    ];
  }
  function mkDoc(agentId, name, content, days) {
    return {
      id: uid('d'),
      agentId,
      name,
      type: extOf(name),
      size: new Blob([content]).size,
      content,
      uploadedAt: now() - days * DAY,
    };
  }
  function seedDocs() {
    return [
      mkDoc(
        'acme',
        'chart_of_accounts_mapping.csv',
        `Zoho Account,Zoho Type,NetSuite Account,NetSuite Type,Subsidiary
Petty Cash,Cash,10100 Petty Cash,Bank,US Parent
Business Bank Account,Bank,10200 Operating Bank - Chase,Bank,US Parent
HDFC Current Account,Bank,10300 HDFC Current,Bank,India Sub
Accounts Receivable,Accounts Receivable,11000 Accounts Receivable,Accounts Receivable,All
Inventory Asset,Stock,12000 Inventory,Other Current Asset,All
Due from India Subsidiary,Other Current Asset,13100 Intercompany Receivable,Other Current Asset,US Parent
Due to US Parent,Other Current Liability,21100 Intercompany Payable,Other Current Liability,India Sub
Accounts Payable,Accounts Payable,20000 Accounts Payable,Accounts Payable,All
GST Payable,Other Current Liability,22100 GST Payable,Other Current Liability,India Sub
Sales,Income,40000 Product Revenue,Income,All
Cost of Goods Sold,Cost of Goods Sold,50000 COGS,Cost of Goods Sold,All
Exchange Gain or Loss,Other Expense,79000 Realized FX Gain/Loss,Other Expense,All`,
        5,
      ),
      mkDoc(
        'acme',
        'tax_code_mapping.csv',
        `Zoho Tax,Rate,NetSuite Tax Code,Nexus,Notes
GST18,18%,IN GST 18% (CGST 9% + SGST 9%),India,Intra-state supplies
IGST18,18%,IN IGST 18%,India,Inter-state supplies
GST12,12%,IN GST 12% (CGST 6% + SGST 6%),India,Intra-state supplies
GST5,5%,IN GST 5%,India,Food and packaging items
Zero Rated,0%,IN Zero Rated Export,India,Exports under LUT
CA Sales Tax,7.25%,CA State Tax Group,United States,Avalara calculates local rates after go-live
Exempt,0%,Not Taxable,United States,Resale certificate on file`,
        5,
      ),
      mkDoc(
        'acme',
        'item_mapping.csv',
        `Zoho Item,Zoho SKU,NetSuite Item,NetSuite Type
Steel Bracket A,SB-100,Steel Bracket A,Inventory Item
Steel Bracket B,SB-200,,Inventory Item
Hex Bolt M8,HB-008,Hex Bolt M8,Inventory Item
Hex Bolt M8,HB-008,Hex Bolt M8 Zinc,Inventory Item
Installation Service,SRV-01,Installation Service,Service Item
Freight Charges,,Freight,Other Charge Item`,
        4,
      ),
      mkDoc(
        'acme',
        'intercompany_process_sop.md',
        `# Intercompany Transfers SOP
Intercompany transfers between US Parent and India Sub are recorded using NetSuite Intercompany Transfer Orders, not manual journal entries.

## Transfer pricing
Transfer pricing is cost plus 8 percent. The finance controller reviews the markup every quarter.

## Elimination
Intercompany receivable 13100 and intercompany payable 21100 are eliminated at month end using the Intercompany Elimination process in NetSuite OneWorld.

## Currency
Intercompany transfers are invoiced in USD. India Sub revalues open intercompany balances in INR at month end using the RBI reference rate.

## Approval
Intercompany transfers above 25,000 USD need CFO approval before the transfer order is fulfilled.`,
        4,
      ),
      mkDoc(
        'acme',
        'vendor_bill_approval_sop.txt',
        `Vendor Bill Approval Process

Vendor bills under 5,000 USD are approved by the AP manager.

Vendor bills between 5,000 and 50,000 USD need approval from the finance controller.

Vendor bills above 50,000 USD require CFO approval and a matched purchase order.

Three-way match: purchase order, item receipt and vendor bill must match within a 2 percent tolerance.

Open bills migrated from Zoho are imported with status Pending Approval and re-routed through the NetSuite approval workflow.`,
        3,
      ),
      mkDoc(
        'globex',
        'customer_field_mapping.csv',
        `QBO Field,NetSuite Field,Transform
Display Name,Company Name,Trim to 83 characters
Customer Type,Category,Map Retail to Retail Customer and Wholesale to Wholesale Customer
Terms,Terms,Net 30 maps to Net 30; Due on receipt maps to Due on Receipt
Tax Resale No,Resale Number,Copy as is
Billing Address,Default Billing Address,Split street into Address 1 and Address 2
Email,Email,Lowercase and validate format`,
        2,
      ),
    ];
  }
  function seedPrompts() {
    const t = now();
    return [
      {
        id: uid('p'),
        title: 'Account mapping lookup',
        category: 'Mapping',
        text: 'Which NetSuite account should the Zoho account “Business Bank Account” map to, and for which subsidiary?',
        createdAt: t - 4 * DAY,
      },
      {
        id: uid('p'),
        title: 'Approval limits summary',
        category: 'Process',
        text: 'Summarize every approval limit in the knowledge base as a list, with the approver for each amount band.',
        createdAt: t - 3 * DAY,
      },
      {
        id: uid('p'),
        title: 'Tax code cross-check',
        category: 'Mapping',
        text: 'List all Zoho tax codes and their NetSuite tax codes, and flag any with a 0% rate.',
        createdAt: t - 2 * DAY,
      },
      {
        id: uid('p'),
        title: 'Weekly status digest',
        category: 'Reporting',
        text: 'What open items, gaps or pending decisions does the knowledge base mention?',
        createdAt: t - 2 * DAY,
      },
      {
        id: uid('p'),
        title: 'UAT scenario ideas',
        category: 'Testing',
        text: 'Suggest user acceptance test scenarios for the intercompany transfer process.',
        createdAt: t - DAY,
      },
    ];
  }
  function seedSchedules() {
    return [
      {
        id: uid('s'),
        agentId: 'acme',
        question: 'Summarize every approval limit with its approver.',
        frequency: 'weekly',
        day: 1,
        dom: 1,
        time: '09:00',
        enabled: true,
        lastRun: null,
        createdAt: now() - 2 * DAY,
      },
      {
        id: uid('s'),
        agentId: 'globex',
        question: 'Which customer fields need a transform?',
        frequency: 'daily',
        day: 1,
        dom: 1,
        time: '08:30',
        enabled: false,
        lastRun: null,
        createdAt: now() - DAY,
      },
    ];
  }
  function freshState() {
    return {
      v: 2,
      settings: defaultSettings(),
      agents: seedAgents(),
      docs: seedDocs(),
      chats: [],
      prompts: seedPrompts(),
      schedules: seedSchedules(),
      checklists: {},
      usage: { questions: 0, liveCalls: 0 },
    };
  }

  /* =================== Storage =================== */
  // The stored text this tab last read or wrote, so a change made in another tab can be spotted.
  let storeRaw = null;
  function loadState() {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const s = JSON.parse(raw);
        storeRaw = raw;
        if (s && s.v === 2 && Array.isArray(s.agents) && Array.isArray(s.docs) && Array.isArray(s.chats)) return s;
      }
    } catch (e) {}
    return null;
  }
  function loadSession() {
    try {
      const a = localStorage.getItem(SESSION_KEY);
      if (a) return JSON.parse(a);
    } catch (e) {}
    try {
      const b = sessionStorage.getItem(SESSION_KEY);
      if (b) return JSON.parse(b);
    } catch (e) {}
    return null;
  }
  function saveSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      if (session) (session.remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {}
  }
  let storageWarned = false;
  function save() {
    try {
      const copy = Object.assign({}, state, { chats: state.chats.filter((c) => !c.temp) });
      const raw = JSON.stringify(copy);
      localStorage.setItem(STORE, raw);
      storeRaw = raw;
    } catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        toast('Browser storage is full or blocked, so changes won’t survive a reload.', 'error');
      }
    }
  }
  function storageBytes() {
    try {
      return new Blob([localStorage.getItem(STORE) || '']).size;
    } catch (e) {
      return 0;
    }
  }

  let state = loadState();
  let isFresh = false;
  if (!state) {
    state = freshState();
    isFresh = true;
  }
  state.settings = Object.assign(defaultSettings(), state.settings || {});
  state.settings.sections = Object.assign({ pinned: true, chats: true }, state.settings.sections || {});
  state.prompts = state.prompts || [];
  state.schedules = state.schedules || [];
  state.checklists = state.checklists || {};
  state.usage = state.usage || { questions: 0, liveCalls: 0 };
  let session = loadSession();

  const getAgent = (id) => state.agents.find((a) => a.id === id) || null;
  // Pins belong to each user: state.pins[userId] is that user's list of pinned agent ids.
  // A user who hasn't pinned anything yet sees the sample defaults (agents saved with pinned: true).
  function pinList() {
    const id = session && session.userId;
    const own = id && state.pins && state.pins[id];
    return Array.isArray(own) ? own : state.agents.filter((a) => a.pinned).map((a) => a.id);
  }
  function isPinned(a) {
    return !!a && pinList().includes(a.id);
  }
  // Pins or unpins an agent for the signed-in user only. Returns true when it is now pinned.
  function togglePin(a) {
    const id = session && session.userId;
    if (!a || !id) return false;
    const on = !isPinned(a);
    const list = pinList().filter((x) => x !== a.id && getAgent(x));
    if (on) list.push(a.id);
    state.pins = Object.assign({}, state.pins, { [id]: list });
    return on;
  }
  const getChat = (id) => state.chats.find((c) => c.id === id) || null;
  const getDoc = (id) => state.docs.find((d) => d.id === id) || null;
  const agentDocs = (id) => state.docs.filter((d) => d.agentId === id);
  const scopeDocsFor = (agentId) => (agentId ? agentDocs(agentId) : state.docs.slice());

  /* =================== Retrieval engine =================== */
  function stem(t) {
    if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
    if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
    return t;
  }
  function terms(s) {
    return [
      ...new Set(
        (
          String(s)
            .toLowerCase()
            .match(/[a-z0-9]+/g) || []
        )
          .filter((t) => t.length > 1 && !STOP.has(t))
          .map(stem),
      ),
    ];
  }
  function parseCsvLine(line) {
    const out = [];
    let cur = '',
      q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') {
        out.push(cur);
        cur = '';
      } else cur += c;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  }
  function csvRows(doc) {
    const lines = String(doc.content || '')
      .split(/\r?\n/)
      .filter((l) => l.trim());
    return { head: parseCsvLine(lines[0] || ''), rows: lines.slice(1).map(parseCsvLine) };
  }
  const chunkCache = new Map();
  function chunkDoc(doc) {
    const key = doc.id + ':' + doc.size + ':' + (doc.content || '').length;
    if (chunkCache.has(key)) return chunkCache.get(key);
    let out = [];
    const text = doc.content || '';
    if (doc.type === 'csv') {
      const { head, rows } = csvRows(doc);
      out = rows.length
        ? rows.map((c) => head.map((h, i) => h + ': ' + (c[i] || '—')).join(' | '))
        : [text.trim()].filter(Boolean);
    } else {
      text
        .split(/\n\s*\n/)
        .map((b) => b.trim())
        .filter(Boolean)
        .forEach((b) => {
          const clean = b.replace(/^#+\s*/gm, '');
          if (clean.length > 600)
            clean
              .split(/\n/)
              .filter((x) => x.trim())
              .forEach((x) => out.push(x.trim()));
          else out.push(clean);
        });
    }
    chunkCache.set(key, out);
    return out;
  }
  function search(docs, q) {
    const qt = terms(q);
    if (!qt.length) return { hits: [], qn: 0 };
    const res = [];
    docs.forEach((d, di) => {
      const nameT = new Set(terms(d.name.replace(/[_.\-]/g, ' ')));
      chunkDoc(d).forEach((c, ci) => {
        const ct = new Set(terms(c));
        let direct = 0,
          score = 0;
        qt.forEach((t) => {
          if (ct.has(t)) {
            direct++;
            score += 1;
          } else if (nameT.has(t)) score += 0.4;
        });
        if (direct > 0) res.push({ doc: d, text: c, score, direct, ci, order: di * 1000 + ci });
      });
    });
    res.sort((a, b) => b.score - a.score || a.order - b.order);
    return { hits: res, qn: qt.length };
  }
  function grounding(hits, qn) {
    if (!hits.length) return null;
    const pct = Math.min(100, Math.round((hits[0].score / Math.max(1, qn)) * 100));
    return {
      pct,
      level: pct >= 60 ? 'High' : pct >= 34 ? 'Medium' : 'Low',
      passages: hits.length,
      docs: new Set(hits.map((h) => h.doc.id)).size,
    };
  }
  function lev(a, b) {
    const m = a.length,
      n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++)
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  function sim(a, b) {
    a = norm(a);
    b = norm(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    const ta = new Set(a.split(' ')),
      tb = new Set(b.split(' '));
    let inter = 0;
    ta.forEach((t) => {
      if (tb.has(t)) inter++;
    });
    const jac = inter / new Set([...ta, ...tb]).size;
    const lv = 1 - lev(a, b) / Math.max(a.length, b.length);
    let s = Math.max(jac, lv * 0.92);
    if (a.includes(b) || b.includes(a)) s = Math.max(s, 0.8);
    return s;
  }
  function findDoc(docs, q) {
    if (!q) return null;
    let best = null,
      bs = 0;
    docs.forEach((d) => {
      const s = Math.max(sim(q, d.name), sim(q, d.name.replace(/\.[a-z]+$/, '').replace(/_/g, ' ')));
      if (s > bs) {
        bs = s;
        best = d;
      }
    });
    return bs >= 0.3 ? best : null;
  }
  function excerptOf(h, showClient) {
    const a = getAgent(h.doc.agentId);
    return { docId: h.doc.id, doc: h.doc.name, client: showClient && a ? a.client : '', ci: h.ci, text: h.text };
  }

  function mapAccount(docs, agent, q) {
    const target = (agent && agent.target) || 'NetSuite';
    const out = [];
    docs
      .filter((d) => d.type === 'csv' && /account/i.test((d.content || '').split(/\r?\n/)[0]))
      .forEach((d) => {
        const { head, rows } = csvRows(d);
        let ti = head.findIndex(
          (h) => h.toLowerCase().includes(target.toLowerCase().split(' ')[0]) && /account/i.test(h),
        );
        if (ti < 0) ti = Math.min(2, head.length - 1);
        rows.forEach((r) => {
          const s = sim(q, r[0]);
          out.push({
            source: r[0],
            target: r[ti] || '',
            type: r[ti + 1] || '',
            extra: r[head.length - 1] || '',
            doc: d.name,
            conf: Math.round(s * 100),
          });
        });
      });
    return out
      .sort((a, b) => b.conf - a.conf)
      .filter((r) => r.conf >= 35)
      .slice(0, 3);
  }
  function healthCheck(doc) {
    const { head, rows } = csvRows(doc);
    const issues = [];
    const seen = {};
    rows.forEach((c, i) => {
      const row = i + 2;
      if (c.length !== head.length)
        issues.push({ sev: 'High', row, msg: 'Has ' + c.length + ' columns; the header has ' + head.length });
      head.forEach((h, j) => {
        if (!(c[j] || '').trim()) issues.push({ sev: j <= 2 ? 'High' : 'Medium', row, msg: h + ' is blank' });
      });
      const key = (c[0] || '').trim().toLowerCase();
      if (key) {
        if (seen[key])
          issues.push({
            sev: 'Medium',
            row,
            msg: 'Duplicate ' + head[0] + ' “' + c[0] + '” (also row ' + seen[key] + ')',
          });
        else seen[key] = row;
      }
    });
    return {
      rows: rows.length,
      cols: head.length,
      head,
      issues,
      score: Math.max(0, 100 - issues.reduce((s, x) => s + (x.sev === 'High' ? 15 : 8), 0)),
    };
  }
  function firstSentence(c) {
    let lines = c.split('\n');
    if (lines.length > 1 && lines[0].length < 60 && !/[.:]$/.test(lines[0])) lines = lines.slice(1);
    const t = lines.join(' ');
    const m = t.match(/^.*?[.!?](\s|$)/);
    return (m ? m[0] : t).trim();
  }
  function checklistItems(doc) {
    if (doc.type === 'csv') return chunkDoc(doc);
    const items = [];
    chunkDoc(doc).forEach((c) => {
      let lines = c.split('\n');
      if (lines.length > 1 && lines[0].length < 60 && !/[.:]$/.test(lines[0])) lines = lines.slice(1);
      lines
        .join(' ')
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 20)
        .forEach((s) => items.push(s));
    });
    return items;
  }
  function localSummary(doc) {
    if (doc.type === 'csv') {
      const { head, rows } = csvRows(doc);
      let t =
        '**' +
        doc.name +
        '** is a mapping table with ' +
        plural(rows.length, 'row') +
        ' and ' +
        plural(head.length, 'column') +
        ': ' +
        head.join(', ') +
        '.\n';
      const lastVals = [...new Set(rows.map((r) => r[head.length - 1]).filter(Boolean))];
      if (lastVals.length && lastVals.length <= 8)
        t += '- ' + head[head.length - 1] + ' values: ' + lastVals.join(', ') + '\n';
      const h = healthCheck(doc);
      t += '- Data quality score: ' + h.score + '/100 (' + plural(h.issues.length, 'issue') + ')\n';
      chunkDoc(doc)
        .slice(0, 3)
        .forEach((c) => {
          t += '- ' + c + '\n';
        });
      return t.trim();
    }
    const words = (doc.content || '').split(/\s+/).filter(Boolean).length;
    const pts = chunkDoc(doc)
      .map(firstSentence)
      .filter((s) => s.length > 25)
      .slice(0, 5);
    return (
      '**' +
      doc.name +
      '** has ' +
      plural(chunkDoc(doc).length, 'passage') +
      ' and about ' +
      words +
      ' words. Key points:\n' +
      pts.map((p) => '- ' + p).join('\n')
    );
  }
  function autoTitle(q) {
    let t = String(q)
      .replace(/^\/(\w+)\s*/, (m, c) => c[0].toUpperCase() + c.slice(1) + ' ')
      .replace(/[?!.]+$/, '')
      .trim();
    t = t
      .replace(
        /^(how (does|do|is|are|should)|what(’|')?s|what (is|are|does)|which|who (approves|is)|can you|please|tell me( about)?)\s+/i,
        '',
      )
      .replace(/^(this|the) client(’s|'s)?\s+/i, '');
    t = t.charAt(0).toUpperCase() + t.slice(1);
    return clip(t, 48) || 'New chat';
  }
  function genInstructionsLocal(v) {
    const lines = [
      'You are the ' +
        (v.name || 'client') +
        ' assistant for ' +
        (v.client || 'the client') +
        ', supporting a ' +
        (v.source || 'legacy system') +
        ' to ' +
        (v.target || 'NetSuite') +
        ' migration.',
      '- Answer only from the uploaded project documents and say clearly when something isn’t covered.',
      '- Quote account numbers, tax codes and field names exactly as they appear.',
      '- Point out when a rule differs by subsidiary, currency or approval limit.',
    ];
    if (v.description && v.description.trim()) lines.push('- Focus: ' + v.description.trim());
    lines.push(
      '- Keep answers ' +
        (v.tone === 'detailed' ? 'thorough, listing every relevant rule.' : 'short and to the point.'),
    );
    return lines.join('\n');
  }
  function buildFollowups(chat, agent, hits) {
    const asked = new Set(chat.messages.filter((m) => m.role === 'user').map((m) => m.text.toLowerCase()));
    const out = [];
    ((agent && agent.starters) || []).forEach((s) => {
      if (out.length < 2 && !asked.has(s.toLowerCase())) out.push({ label: s, text: s });
    });
    if (hits && hits[0]) out.push({ label: 'Summarize ' + hits[0].doc.name, text: '/summarize ' + hits[0].doc.name });
    return out.slice(0, 3);
  }
  function localAnswer(chat, q) {
    const agent = getAgent(chat.agentId);
    const docs = scopeDocsFor(chat.agentId);
    const who = agent ? agent.client + '’s' : 'your agents’';
    if (/^\s*(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(q))
      return {
        kind: 'greeting',
        text:
          'Hi! I’m ' +
          (agent ? 'the ' + agent.name : 'your Copilot') +
          '. Ask about ' +
          (agent ? agent.client + '’s' : 'any client’s') +
          ' chart of accounts, mappings or processes, or type **/help** to see commands.',
        excerpts: [],
      };
    if (/\b(what can you do|help me|capabilities)\b/i.test(q)) return runCommand(chat, '/help');
    if (/^(list|show|what)\b.*\b(documents?|files?|docs)\b/i.test(q)) return runCommand(chat, '/docs');
    if (!docs.length)
      return {
        kind: 'no-docs',
        text: agent
          ? 'This agent doesn’t have any documents yet. Add files in its Knowledge tab, then ask again.'
          : 'None of your agents have documents yet. Upload files in Knowledge, then ask again.',
        excerpts: [],
      };
    const limit = agent ? (agent.tone === 'detailed' ? 5 : 3) : 4;
    const found = search(docs, q);
    const qn = found.qn;
    // A passage counts only when it matches enough of the question: more than half of its terms, or at
    // least two terms and 40%. One shared word ("item", "capital") is not an answer.
    const hits = found.hits.filter((h) => h.direct / qn > 0.5 || (h.direct >= 2 && h.direct / qn >= 0.4));
    let top = hits.slice(0, limit);
    // The agent's instructions may ask to point out where subsidiaries differ: show one passage per subsidiary.
    const split = agent && /subsidiar/i.test(agent.instructions || '') ? bySubsidiary(hits, top) : null;
    if (split) top = split.top;
    if (!top.length) {
      const other = agent && otherClientIn(q, agent);
      if (other)
        return {
          kind: 'no-match',
          text:
            'I couldn’t find anything about ' +
            other.client +
            ' in ' +
            who +
            ' knowledge base. This agent only answers from ' +
            agent.client +
            '’s documents; ask the ' +
            other.name +
            ' instead.',
          excerpts: [],
        };
      if (agent && agent.kbOnly === false)
        return {
          kind: 'general',
          text: 'The knowledge base doesn’t cover this. As general practice, confirm the rule with the client’s finance controller, then add it to the knowledge base so I can answer from it next time.',
          excerpts: [],
        };
      return {
        kind: 'no-match',
        text:
          'I couldn’t find anything about that in ' +
          who +
          ' knowledge base. Try different keywords, or upload a document that covers it.',
        excerpts: [],
      };
    }
    const g = grounding(top, qn);
    let text =
      agent && agent.tone === 'detailed'
        ? 'I found ' +
          plural(top.length, 'relevant passage') +
          ' across ' +
          plural(g.docs, 'document') +
          ' in ' +
          who +
          ' knowledge base. The strongest match is in **' +
          top[0].doc.name +
          '**. Check each excerpt against the source before using it in a deliverable.'
        : agent
          ? 'Here’s what ' + who + ' knowledge base says:'
          : 'Across your agents’ knowledge bases, here’s what I found:';
    if (split) text = split.note + '\n\n' + text;
    // Instructions such as "Always answer in a table." put the matching rows in a table.
    if (agent && /\b(in|as|using|with) (a |the )?tables?\b|\btabular\b|\btable format\b/i.test(agent.instructions || ''))
      text += '\n\n' + hitsTable(top);
    return {
      kind: 'answer',
      text,
      excerpts: top.map((h) => excerptOf(h, !agent)),
      grounding: g,
      followups: buildFollowups(chat, agent, top),
    };
  }
  // Groups the matching passages by the subsidiary (or nexus / entity / country) they apply to. When the
  // best matches differ by subsidiary, returns one passage per subsidiary first and a note saying so.
  function bySubsidiary(hits, top) {
    const keyOf = (h) => {
      const m = h.text.match(/(?:^|\|\s*)(Subsidiary|Nexus|Entity|Country|Region)\s*:\s*([^|\n]+)/i);
      const v = m && m[2].trim();
      return v && !/^(all|—|-|n\/a)$/i.test(v) ? { col: m[1], val: v } : null;
    };
    if (!top.length) return null;
    const best = top[0].score;
    const groups = new Map();
    let col = '';
    hits.forEach((h) => {
      const k = h.score >= best * 0.8 && keyOf(h);
      if (!k) return;
      col = col || k.col;
      if (!groups.has(k.val)) groups.set(k.val, h);
    });
    if (groups.size < 2) return null;
    const firsts = [...groups.values()];
    const rest = top.filter((h) => firsts.indexOf(h) < 0);
    const vals = [...groups.keys()];
    return {
      top: firsts.concat(rest).slice(0, Math.max(top.length, firsts.length)),
      note:
        'This differs by ' +
        (/subsidiar/i.test(col) ? 'subsidiary' : 'subsidiary (' + col.toLowerCase() + ')') +
        ': ' +
        vals.slice(0, -1).map((v) => '**' + v + '**').join(', ') +
        ' and **' +
        vals[vals.length - 1] +
        '** each have their own entry below.',
    };
  }
  // Another client's agent named in the question (e.g. "Globex" asked of the Acme agent), if any.
  function otherClientIn(q, agent) {
    const qt = new Set(terms(q));
    const mine = new Set(terms(agent.name + ' ' + agent.client));
    return (
      state.agents.find(
        (o) =>
          o.id !== agent.id &&
          terms(o.client).concat(terms(o.name).slice(0, 1)).some((t) => t.length > 2 && qt.has(t) && !mine.has(t)),
      ) || null
    );
  }
  // The matching passages as a Markdown table. Rows from one CSV document keep its columns.
  function hitsTable(top) {
    const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim() || '—';
    const sameCsv = top.length && top.every((h) => h.doc === top[0].doc && h.doc.type === 'csv');
    if (sameCsv) {
      const head = csvRows(top[0].doc).head;
      const rows = top.map((h) => {
        const vals = {};
        h.text.split(' | ').forEach((p) => {
          const i = p.indexOf(': ');
          if (i > 0) vals[p.slice(0, i)] = p.slice(i + 2);
        });
        return '| ' + head.map((c) => cell(vals[c])).join(' | ') + ' |';
      });
      return '| ' + head.map(cell).join(' | ') + ' |\n|' + head.map(() => '---').join('|') + '|\n' + rows.join('\n');
    }
    return (
      '| Source | Details |\n|---|---|\n' + top.map((h) => '| ' + cell(h.doc.name) + ' | ' + cell(h.text) + ' |').join('\n')
    );
  }
  function runCommand(chat, text) {
    const agent = getAgent(chat.agentId);
    const docs = scopeDocsFor(chat.agentId);
    const m = text.trim().match(/^\/(\w+)\s*(.*)$/);
    const cmd = m ? m[1].toLowerCase() : '';
    const arg = m ? m[2].trim() : '';
    const R = (t, extra) => Object.assign({ kind: 'tool', text: t, excerpts: [] }, extra || {});
    if (cmd === 'help')
      return R(
        'Here’s what I can do:\n- Answer questions from ' +
          (agent ? agent.client + '’s' : 'every agent’s') +
          ' documents, with sources\n' +
          COMMANDS.map((c) => '- **' + c.cmd + '**' + (c.args ? ' ' + c.args : '') + ': ' + c.desc).join('\n') +
          '\n- Type **@** on the home screen to pick an agent',
      );
    if (cmd === 'docs') {
      if (!docs.length) return R('There are no documents in scope yet.');
      return R(
        'There ' +
          (docs.length === 1 ? 'is ' : 'are ') +
          plural(docs.length, 'document') +
          ' in scope:\n| Document | Type | Passages |' +
          (agent ? '' : ' Agent |') +
          '\n|---|---|---|' +
          (agent ? '' : '---|') +
          '\n' +
          docs
            .map(
              (d) =>
                '| ' +
                d.name +
                ' | ' +
                d.type.toUpperCase() +
                ' | ' +
                chunkDoc(d).length +
                ' |' +
                (agent ? '' : ' ' + (getAgent(d.agentId) || {}).client + ' |'),
            )
            .join('\n'),
      );
    }
    if (cmd === 'summarize') {
      if (!arg) return R('Add a document name, for example **/summarize tax_code_mapping.csv**.');
      const d = findDoc(docs, arg);
      if (!d) return R('I couldn’t find a document matching “' + arg + '”. Type **/docs** to see what’s available.');
      return R(localSummary(d), {
        excerpts: [{ docId: d.id, doc: d.name, client: '', ci: 0, text: chunkDoc(d)[0] || '' }],
      });
    }
    if (cmd === 'map') {
      if (!arg) return R('Add an account name, for example **/map HDFC Current Account**.');
      const r = mapAccount(docs, agent, arg);
      if (!r.length)
        return R('I couldn’t find an account close to “' + arg + '” in any chart of accounts mapping in scope.');
      return R(
        'Suggested mappings for **' +
          arg +
          '**:\n| Source account | Suggested target | Type | Confidence |\n|---|---|---|---|\n' +
          r.map((x) => '| ' + x.source + ' | ' + x.target + ' | ' + x.type + ' | ' + x.conf + '% |').join('\n') +
          '\nSource: [' +
          r[0].doc +
          ']',
      );
    }
    if (cmd === 'health') {
      const csvs = docs.filter((d) => d.type === 'csv');
      const d = arg ? findDoc(csvs, arg) : csvs[0];
      if (!d)
        return R(
          arg ? 'I couldn’t find a CSV document matching “' + arg + '”.' : 'There are no CSV mapping files in scope.',
        );
      const h = healthCheck(d);
      return R(
        '**' +
          d.name +
          '** scored **' +
          h.score +
          '/100** (' +
          plural(h.rows, 'row') +
          ', ' +
          plural(h.issues.length, 'issue') +
          ').' +
          (h.issues.length
            ? '\n| Row | Severity | Issue |\n|---|---|---|\n' +
              h.issues.map((i) => '| ' + i.row + ' | ' + i.sev + ' | ' + i.msg + ' |').join('\n')
            : '\nNo blanks, duplicates or column mismatches found.'),
      );
    }
    if (cmd === 'checklist') {
      const pool = docs.filter((d) => d.type !== 'csv');
      const d = arg ? findDoc(docs, arg) : pool[0];
      if (!d)
        return R(arg ? 'I couldn’t find a document matching “' + arg + '”.' : 'There are no SOP documents in scope.');
      return R(
        'Checklist from **' +
          d.name +
          '**:\n' +
          checklistItems(d)
            .map((s) => '- ☐ ' + s)
            .join('\n') +
          '\nOpen **AI tools › SOP checklist** to tick items off.',
      );
    }
    return R('Unknown command **/' + cmd + '**. Type **/help** to see the commands.');
  }
  function liveTier() {
    return { low: 'quick', medium: 'default', high: 'complex' }[ui.effort] || 'default';
  }
  function liveErrorCopy(code) {
    return (
      {
        not_granted:
          'Nova Live wasn’t allowed, so I can’t use it in this view. Switch to Nova Local, or allow it from the artifact’s Permissions menu.',
        not_configured: 'Nova Live isn’t set up on this server. Ask an admin to add an AI_API_KEY.',
        refusal: 'Nova Live declined to answer this. Try rephrasing, or switch to Nova Local.',
        network: 'Nova Live couldn’t reach the server. Check your connection and try again.',
        rate_limited: 'Nova Live is busy right now. Wait a minute and try again.',
        sampling_disabled: 'Nova Live is turned off for your account. Switch to Nova Local.',
      }[code] || 'Nova Live couldn’t answer (' + (code || 'error') + '). Try again or switch to Nova Local.'
    );
  }

  /* =================== UI state =================== */
  const ui = {
    login: {
      email: '',
      remember: true,
      errors: {},
      banner: '',
      loading: false,
      showPw: false,
      attempts: 0,
      lockUntil: 0,
      capsOn: false,
    },
    mode: 'agent',
    homeAgent: (state.agents.find((a) => isPinned(a)) || state.agents[0] || {}).id || null,
    model: 'local',
    effort: state.settings.effort,
    temp: false,
    draft: {},
    gen: null,
    stick: true,
    listening: false,
    speaking: null,
    editing: null,
    pop: null,
    modal: null,
    palette: null,
    chatFilter: 'all',
    slash: null,
    sideOpen: false,
    agentQ: '',
    agentSource: 'all',
    agentSort: 'newest',
    kb: { agent: 'all', q: '', sel: new Set(), uploadAgent: (state.agents[0] || {}).id || '' },
    agentKbQ: '',
    builder: null,
    cfg: null,
    genLoading: false,
    tools: {
      agent: (state.agents[0] || {}).id || '',
      mapQ: '',
      mapResult: null,
      batch: '',
      batchResult: null,
      healthDoc: '',
      health: null,
      checkDoc: '',
      sumDoc: '',
      summary: null,
      sumLoading: false,
    },
    prompts: { q: '', cat: 'all' },
  };
  const caps = { sample: null, dictation: null, tts: null, downloads: null };
  // Social sign-in buttons shown on the sign-in page; updated from /api/auth/providers at start-up.
  const authProviders = { google: true, apple: false };
  // True when Nova Live runs through the server and the provider can search the web for live facts.
  let aiWeb = false;

  async function loadCaps() {
    if (!window.claude || typeof window.claude.use !== 'function') return;
    await Promise.all(
      ['sample', 'dictation', 'tts', 'downloads'].map(async (n) => {
        try {
          caps[n] = await window.claude.use(n);
        } catch (e) {
          caps[n] = null;
        }
      }),
    );
    if (caps.dictation) {
      caps.dictation.onFinal(({ text }) => {
        if (!text) return;
        const ta = $('#composer-input');
        const key = ta ? ta.dataset.key : 'home';
        const cur = ui.draft[key] || '';
        ui.draft[key] = (cur && !/\s$/.test(cur) ? cur + ' ' : cur) + text.trim();
        if (ta) {
          ta.value = ui.draft[key];
          onComposerInput(ta);
        }
      });
      caps.dictation.onPartial(({ text }) => {
        const p = $('#dict-partial');
        if (p) p.textContent = text || '';
      });
      caps.dictation.onState(({ state: st, reason }) => {
        ui.listening = st !== 'idle';
        const b = $('[data-testid="btn-mic"]');
        if (b) {
          b.classList.toggle('listening', ui.listening);
          b.setAttribute('aria-pressed', String(ui.listening));
        }
        if (st === 'idle') {
          const p = $('#dict-partial');
          if (p) p.textContent = '';
          if (reason === 'unavailable') {
            caps.dictation = null;
            render();
            toast('Voice input isn’t available here. You can keep typing.', 'error');
          } else if (reason === 'upstream_error')
            toast('Voice input stopped because of a microphone problem.', 'error');
        }
      });
    }
    if (caps.tts)
      caps.tts.onState(({ state: st }) => {
        if (st === 'idle') {
          ui.speaking = null;
          refreshSpeak();
        }
      });
    if (state.settings.defaultModel === 'live' && caps.sample) ui.model = 'live';
    render();
  }

  /* =================== Settings & theme =================== */
  function resolvedDark() {
    const t = state.settings.theme;
    if (t === 'dark') return true;
    if (t === 'light') return false;
    return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applySettings() {
    const r = document.documentElement,
      s = state.settings;
    if (s.theme === 'light' || s.theme === 'dark') r.setAttribute('data-theme', s.theme);
    else r.removeAttribute('data-theme');
    if (s.accent && s.accent !== 'cyan') r.setAttribute('data-accent', s.accent);
    else r.removeAttribute('data-accent');
    if (s.font && s.font !== 'md') r.setAttribute('data-font', s.font);
    else r.removeAttribute('data-font');
    if (s.reduceMotion) r.setAttribute('data-motion', 'reduce');
    else r.removeAttribute('data-motion');
    const style = nova().style;
    if (style && style !== 'classic') r.setAttribute('data-nova', style);
    else r.removeAttribute('data-nova');
  }
  if (window.matchMedia)
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.settings.theme === 'system') render();
    });

  /* =================== Toasts =================== */
  function toast(msg, type, action) {
    const box = $('#toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : '');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.setAttribute('data-testid', type === 'error' ? 'toast-error' : 'toast-success');
    el.innerHTML =
      '<span data-testid="toast-message">' +
      esc(msg) +
      '</span>' +
      (action ? '<button data-testid="toast-action">' + esc(action.label) + '</button>' : '') +
      '<button class="x" aria-label="Dismiss" data-testid="btn-toast-close">✕</button>';
    if (action)
      el.querySelector('[data-testid="toast-action"]').onclick = () => {
        el.remove();
        action.fn();
      };
    el.querySelector('.x').onclick = () => el.remove();
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), action ? 6000 : 3600);
  }

  /* =================== Routing =================== */
  function parseRoute() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!session) {
      if (h !== 'login') history.replaceState(null, '', '#login');
      return { name: 'login' };
    }
    if (h === '' || h === 'login' || h === 'new') {
      if (h !== 'new') history.replaceState(null, '', '#new');
      return { name: 'new' };
    }
    let m;
    if ((m = h.match(/^chat-([a-z0-9]+)$/))) return { name: 'chat', id: m[1] };
    if (h === 'agents') return { name: 'agents' };
    if (h === 'create-agent') return { name: 'builder' };
    if ((m = h.match(/^agent-([a-z0-9]+)(?:-(knowledge|config|analytics))?$/)))
      return { name: 'agent', id: m[1], tab: m[2] || 'overview' };
    if (h === 'knowledge') return { name: 'knowledge' };
    if ((m = h.match(/^tools(?:-(health|checklist|summarize))?$/))) return { name: 'tools', tab: m[1] || 'mapper' };
    if (h === 'prompts' || h === 'scheduled' || h === 'customize') return { name: h };
    return { name: 'notfound' };
  }
  function go(h) {
    if (location.hash.slice(1) === h) render();
    else location.hash = h;
  }
  let route = { name: 'login' };

  /* =================== Render =================== */
  const appEl = $('#app');
  function render() {
    applySettings();
    const ae = document.activeElement;
    const focusId = ae && ae.id && ae.matches('input,textarea,select') ? ae.id : null;
    const selS = focusId && ae.selectionStart != null ? ae.selectionStart : null;
    const threadEl = $('#thread');
    const keepScroll = threadEl && !ui.stick ? threadEl.scrollTop : null;
    route = parseRoute();
    if (!session) {
      appEl.className = 'login-mode';
      appEl.innerHTML = viewLogin();
      document.title = 'Sign in · ERP Consultant Copilot';
      renderOverlays();
      restoreFocus(focusId, selS);
      return;
    }
    appEl.className = (state.settings.sidebarCollapsed ? 'collapsed ' : '') + (ui.sideOpen ? 'side-open' : '');
    appEl.innerHTML =
      sidebarHtml() +
      '<div class="scrim" data-action="close-side"></div><main class="main" id="main" data-testid="main">' +
      mainHtml() +
      '</main>';
    document.title = pageTitle() + ' · ERP Consultant Copilot';
    const t = $('#thread');
    if (t) {
      if (keepScroll != null) t.scrollTop = keepScroll;
      else t.scrollTop = t.scrollHeight;
    }
    const ta = $('#composer-input');
    if (ta) autosize(ta);
    renderOverlays();
    restoreFocus(focusId, selS);
  }
  function restoreFocus(id, sel) {
    if (!id) return;
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) {
      el.focus();
      if (sel != null && el.setSelectionRange)
        try {
          el.setSelectionRange(sel, sel);
        } catch (e) {}
    }
  }
  function pageTitle() {
    const r = route;
    if (r.name === 'chat') {
      const c = getChat(r.id);
      return c ? c.title : 'Chat';
    }
    if (r.name === 'agent') {
      const a = getAgent(r.id);
      return a ? a.name : 'Agent';
    }
    return (
      {
        new: 'New chat',
        agents: 'Agents',
        builder: 'Create agent',
        knowledge: 'Knowledge',
        tools: 'AI tools',
        prompts: 'Prompt library',
        scheduled: 'Scheduled',
        customize: 'Customize',
        notfound: 'Not found',
      }[r.name] || 'Copilot'
    );
  }
  function renderOverlays() {
    renderPop();
    renderModal();
  }
  function mainHtml() {
    const r = route;
    switch (r.name) {
      case 'new':
        return viewHome();
      case 'chat':
        return viewChat(r.id);
      case 'agents':
        return viewAgents();
      case 'builder':
        return viewBuilder();
      case 'agent':
        return viewAgent(r);
      case 'knowledge':
        return viewKnowledge();
      case 'tools':
        return viewTools(r.tab);
      case 'prompts':
        return viewPrompts();
      case 'scheduled':
        return viewScheduled();
      case 'customize':
        return viewCustomize();
      default:
        return viewNotFound('Page not found', 'The link may be broken or the item was deleted.');
    }
  }

  function topbar(title, right) {
    return (
      '<div class="main-top" data-testid="top-bar"><button class="iconbtn side-open-btn" data-action="open-side" data-testid="btn-open-sidebar" aria-label="Open sidebar">' +
      icon('sidebar') +
      '</button><div class="top-title">' +
      (title || '') +
      '</div><span class="spacer"></span>' +
      (right || '') +
      (novaOn('palette')
        ? '<button class="iconbtn pal-btn" data-action="open-palette" data-testid="btn-open-palette" aria-label="Search and commands (Ctrl+K)" title="Search and commands (Ctrl+K)">' +
          icon('search') +
          '<kbd>Ctrl K</kbd></button>'
        : '') +
      '<button class="iconbtn" data-action="toggle-theme" data-testid="btn-theme" aria-label="Switch to ' +
      (resolvedDark() ? 'light' : 'dark') +
      ' theme" title="Switch theme">' +
      icon(resolvedDark() ? 'sun' : 'moon') +
      '</button></div>'
    );
  }
  // back: optional [hash, label] for a link back to the list the item came from, e.g. ['agents', 'Back to Agents'].
  function viewNotFound(t, p, back) {
    return (
      topbar('') +
      '<div class="page"><div class="page-inner"><div class="empty" data-testid="page-not-found"><h2 data-testid="page-title">' +
      esc(t) +
      '</h2><p>' +
      esc(p) +
      '</p><div class="row-center" style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">' +
      (back
        ? '<a class="btn primary" href="#' + back[0] + '" data-testid="btn-back-' + back[0] + '">' + esc(back[1]) + '</a><a class="btn" href="#new" data-testid="btn-go-home">Start a new chat</a>'
        : '<a class="btn primary" href="#new" data-testid="btn-go-home">Start a new chat</a>') +
      '</div></div></div></div>'
    );
  }
  // 403: the item exists but this user may not open it. Nothing about it is shown.
  function viewDenied(t, p, back) {
    return (
      topbar('') +
      '<div class="page"><div class="page-inner"><div class="empty" data-testid="page-access-denied"><h2 data-testid="page-title">' +
      esc(t) +
      '</h2><p>' +
      esc(p) +
      '</p>' +
      (back ? '<a class="btn primary" href="#' + back[0] + '" data-testid="btn-back-' + back[0] + '">' + esc(back[1]) + '</a>' : '') +
      '</div></div></div>'
    );
  }

  /* =================== Sidebar =================== */
  function isNav(n) {
    const r = route.name;
    if (n === 'agents') return r === 'agents' || r === 'agent' || r === 'builder';
    return r === n;
  }
  function filteredChats() {
    const f = ui.chatFilter;
    return myChats()
      .filter((c) => f === 'all' || (f === 'ask' ? !c.agentId : c.agentId === f))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  function chatLink(c) {
    const active = route.name === 'chat' && route.id === c.id;
    return (
      '<div class="chat-link' +
      (active ? ' active' : '') +
      '" data-testid="chat-item" data-chat-id="' +
      c.id +
      '"><a href="#chat-' +
      c.id +
      '" data-testid="chat-link" ' +
      (active ? 'aria-current="page"' : '') +
      '>' +
      (c.temp ? icon('ghost', 'sm') : c.scheduled ? icon('clock', 'sm') : '<span class="dot"></span>') +
      '<span class="t" data-testid="chat-item-title">' +
      esc(c.title) +
      '</span></a><button class="iconbtn sm more" data-action="pop" data-value="chat-menu" data-id="' +
      c.id +
      '" data-testid="btn-chat-menu" aria-label="Options for ' +
      esc(c.title) +
      '">' +
      icon('more') +
      '</button></div>'
    );
  }
  function sidebarHtml() {
    const s = state.settings.sections;
    const nav = (href, ic, label, tid, extra) =>
      '<a href="#' +
      href +
      '" class="side-link" data-testid="' +
      tid +
      '" ' +
      (isNav(href === 'new' ? 'new' : href) ? 'aria-current="page"' : '') +
      '>' +
      icon(ic) +
      '<span>' +
      label +
      '</span>' +
      (extra || '') +
      '</a>';
    const pinnedAgents = state.agents.filter((a) => isPinned(a));
    const pinnedChats = myChats()
      .filter((c) => c.pinned)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const chats = filteredChats().filter((c) => !c.pinned);
    const filterLabel =
      ui.chatFilter === 'all'
        ? ''
        : ui.chatFilter === 'ask'
          ? 'Ask mode'
          : (getAgent(ui.chatFilter) || {}).client || '';
    return (
      '<aside class="sidebar" data-testid="sidebar" aria-label="Sidebar">' +
      '<div class="side-top"><button class="iconbtn" data-action="toggle-sidebar" data-testid="btn-toggle-sidebar" aria-label="Collapse sidebar" title="Collapse sidebar (Ctrl+B)">' +
      icon('sidebar') +
      '</button>' +
      '<button class="iconbtn" data-action="nav-back" data-testid="btn-nav-back" aria-label="Back">' +
      icon('left') +
      '</button><button class="iconbtn" data-action="nav-forward" data-testid="btn-nav-forward" aria-label="Forward">' +
      icon('right') +
      '</button><span class="spacer"></span><span class="brand-mini" data-testid="brand">' +
      logoSvg() +
      'Copilot</span></div>' +
      '<nav class="side-nav" aria-label="Main">' +
      '<a href="#new" class="side-link new" data-testid="nav-new" ' +
      (route.name === 'new' ? 'aria-current="page"' : '') +
      '>' +
      icon('plus') +
      '<span>New chat</span><kbd class="hide-sm">Ctrl ⇧ O</kbd></a>' +
      '<button class="side-link" data-action="open-palette" data-testid="nav-search">' +
      icon('search') +
      '<span>Search</span><kbd class="hide-sm">Ctrl K</kbd></button>' +
      nav(
        'agents',
        'bot',
        'Agents',
        'nav-agents',
        '<span class="badge" data-testid="nav-agent-count">' + state.agents.length + '</span>',
      ) +
      nav('knowledge', 'book', 'Knowledge', 'nav-knowledge') +
      nav('tools', 'spark', 'AI tools', 'nav-tools', '<span class="pill accent">New</span>') +
      nav('prompts', 'library', 'Prompt library', 'nav-prompts') +
      nav('scheduled', 'clock', 'Scheduled', 'nav-scheduled') +
      nav('customize', 'sliders', 'Customize', 'nav-customize') +
      (isAdmin()
        ? '<a href="#admin" class="side-link" data-testid="nav-admin-console">' +
          icon('shield') +
          '<span>Admin console</span></a>'
        : '') +
      '</nav><div class="side-scroll">' +
      '<button class="side-h" data-action="toggle-section" data-value="pinned" aria-expanded="' +
      s.pinned +
      '" data-testid="section-pinned">Pinned ' +
      icon('chev') +
      '</button>' +
      (s.pinned
        ? '<div data-testid="pinned-list">' +
          (pinnedAgents.length || pinnedChats.length
            ? pinnedAgents
                .map(
                  (a) =>
                    '<div class="chat-link" data-testid="pinned-agent">' +
                    (canViewAgent(a)
                      ? '<a href="#agent-' + a.id + '">'
                      : '<a href="#new" data-action="start-agent-chat" data-id="' + a.id + '">') +
                    avatar(a, 'xs') +
                    '<span class="t">' +
                    esc(a.name) +
                    '</span></a></div>',
                )
                .join('') + pinnedChats.map(chatLink).join('')
            : '<p class="side-empty" data-testid="pinned-empty">Pin agents or chats to keep them here.</p>') +
          '</div>'
        : '') +
      '<div class="side-h-row"><button class="side-h" data-action="toggle-section" data-value="chats" aria-expanded="' +
      s.chats +
      '" data-testid="section-chats">Chats' +
      (filterLabel ? ' · ' + esc(filterLabel) : '') +
      ' ' +
      icon('chev') +
      '</button><button class="iconbtn sm" data-action="pop" data-value="chat-filter" data-testid="btn-chat-filter" aria-label="Filter chats" aria-pressed="' +
      (ui.chatFilter !== 'all') +
      '">' +
      icon('filter') +
      '</button></div>' +
      (s.chats
        ? '<div data-testid="chat-list">' +
          (chats.length
            ? chats.map(chatLink).join('')
            : '<p class="side-empty" data-testid="chats-empty">' +
              (ui.chatFilter === 'all' ? 'No chats yet.' : 'No chats match this filter.') +
              '</p>') +
          '</div>'
        : '') +
      '</div><div class="side-foot"><button class="user-btn" data-action="pop" data-value="user-menu" data-testid="btn-user-menu"><span class="uavatar">' +
      esc(initials(state.settings.displayName)) +
      '</span><span class="who"><span data-testid="user-name">' +
      esc(state.settings.displayName) +
      '</span> <small data-testid="user-org">· ' +
      esc(state.settings.org) +
      '</small></span><span class="pill ' +
      (isAdmin() ? 'role-admin' : '') +
      '" data-testid="user-role">' +
      (isAdmin() ? 'Admin' : 'User') +
      '</span>' +
      icon('chev', 'sm') +
      '</button></div></aside>'
    );
  }

  /* =================== Home =================== */
  function greeting() {
    const h = new Date().getHours();
    const first = String(state.settings.displayName || '').split(' ')[0] || 'there';
    if (h >= 22 || h < 5) return 'Hello, night owl';
    if (h < 12) return 'Good morning, ' + first;
    if (h < 17) return 'Good afternoon, ' + first;
    return 'Good evening, ' + first;
  }
  function viewHome() {
    const agent = ui.mode === 'agent' ? getAgent(ui.homeAgent) : null;
    const ideas = [
      ['bot', 'Build an agent from a client brief', 'create-agent', 'idea-create-agent'],
      ['shield', 'Check a mapping file for gaps', 'tools-health', 'idea-health-check'],
      ['list', 'Turn an SOP into a checklist', 'tools-checklist', 'idea-checklist'],
      ['clock', 'Schedule a weekly status digest', 'scheduled', 'idea-schedule'],
    ];
    const right =
      '<button class="iconbtn" data-action="toggle-temp" aria-pressed="' +
      ui.temp +
      '" data-testid="btn-temp-chat" aria-label="Temporary chat" title="Temporary chat">' +
      icon('ghost') +
      '</button>';
    return (
      topbar('', right) +
      '<div class="home" data-testid="page-home"><div class="aurora" aria-hidden="true"></div><div class="home-center">' +
      '<div class="hero">' +
      logoSvg('logo-draw') +
      '<h1 data-testid="greeting">' +
      esc(greeting()) +
      '</h1></div>' +
      (ui.temp
        ? '<div class="temp-banner" data-testid="temp-banner">' +
          icon('ghost', 'sm') +
          'Temporary chat: it won’t be saved after you reload.</div>'
        : '') +
      (isAdmin()
        ? '<div class="temp-banner admin-banner" data-testid="admin-chat-banner">' +
          icon('shield', 'sm') +
          'Admin: Chat prompts can delete or update database rows after you confirm.</div>'
        : '') +
      composerHtml('home', null) +
      (agent && agent.starters && agent.starters.length
        ? '<div class="starters" data-testid="starter-list">' +
          agent.starters
            .map(
              (s) =>
                '<button class="chip" data-action="send-text" data-value="' +
                esc(s) +
                '" data-testid="starter-chip">' +
                esc(s) +
                '</button>',
            )
            .join('') +
          '</div>'
        : '') +
      '<section class="ideas" data-testid="ideas"><h2>Ideas for you</h2>' +
      ideas
        .map(
          (i) =>
            '<button class="idea" data-action="go" data-value="' +
            i[2] +
            '" data-testid="' +
            i[3] +
            '"><span class="ii">' +
            icon(i[0]) +
            '</span>' +
            i[1] +
            '</button>',
        )
        .join('') +
      '</section>' +
      '</div></div>'
    );
  }

  /* =================== Composer =================== */
  function composerHtml(key, chat) {
    const draft = ui.draft[key] || '';
    const busy = !!ui.gen;
    const agentId = chat ? chat.agentId : ui.mode === 'agent' ? ui.homeAgent : null;
    const agent = getAgent(agentId);
    const generatingHere = busy && chat && ui.gen.chatId === chat.id;
    return (
      '<div class="composer-wrap" data-testid="composer-wrap"><form class="composer" data-form="composer" data-key="' +
      key +
      '" data-testid="composer" novalidate>' +
      '<div class="slash-pop" id="slash-pop" data-testid="slash-menu" role="listbox" hidden></div>' +
      '<label for="composer-input" class="visually-hidden">Message</label>' +
      '<textarea id="composer-input" data-key="' +
      key +
      '" rows="2" maxlength="' +
      MAX_MSG +
      '" placeholder="' +
      (chat ? 'Reply to ' + esc(agent ? agent.name : 'Copilot') + '…' : 'How can I help you today?') +
      '" data-testid="input-message" aria-describedby="composer-hint">' +
      esc(draft) +
      '</textarea>' +
      '<div class="dict-partial" id="dict-partial" data-testid="dictation-partial" aria-live="polite"></div>' +
      '<div class="composer-row"><button type="button" class="iconbtn" data-action="pop" data-value="plus" data-testid="btn-composer-plus" aria-label="Add files, prompts or commands">' +
      icon('plus') +
      '</button>' +
      (chat
        ? '<span class="ctx-badge" data-testid="chat-scope">' +
          (agent ? avatar(agent, 'xs') + esc(agent.name) : icon('globe', 'sm') + 'Chat · company database') +
          '</span>'
        : '<div class="seg" role="group" aria-label="Mode" data-testid="mode-toggle"><button type="button" data-action="set-mode" data-value="ask" aria-pressed="' +
          (ui.mode === 'ask') +
          '" data-testid="mode-ask" title="Query the company database and every knowledge base">Chat</button><button type="button" data-action="set-mode" data-value="agent" aria-pressed="' +
          (ui.mode === 'agent') +
          '" data-testid="mode-agent" title="Chat with one client agent">Agent</button></div>') +
      '<span class="spacer"></span><button type="button" class="iconbtn nova-btn" data-action="pop" data-value="nova" data-testid="btn-nova-settings" aria-label="Nova interface and features" title="Nova interface and features">' +
      icon('spark') +
      '</button><button type="button" class="model-btn" data-action="pop" data-value="model" data-testid="btn-model-picker" aria-label="Model and effort"><span data-testid="model-name">' +
      (ui.model === 'live' ? 'Nova Live' : 'Nova Local') +
      '</span><small data-testid="effort-label">' +
      { low: 'Low', medium: 'Medium', high: 'High' }[ui.effort] +
      '</small>' +
      icon('chev', 'sm') +
      '</button>' +
      (caps.dictation
        ? '<button type="button" class="iconbtn mic-btn' +
          (ui.listening ? ' listening' : '') +
          '" data-action="mic" data-testid="btn-mic" aria-pressed="' +
          ui.listening +
          '" aria-label="Voice input">' +
          icon('mic') +
          '</button>'
        : '') +
      (generatingHere
        ? '<button type="button" class="send-btn stop" data-action="stop" data-testid="btn-stop" aria-label="Stop generating">' +
          icon('stop') +
          '</button>'
        : '<button type="submit" class="send-btn" data-testid="btn-send" aria-label="Send message" ' +
          (!draft.trim() || busy ? 'disabled' : '') +
          '>' +
          icon('up') +
          '</button>') +
      '</div></form><div class="composer-sub" id="composer-hint">' +
      (!chat && ui.mode === 'agent'
        ? '<button type="button" class="ctx-btn" data-action="pop" data-value="agent-pick" data-testid="btn-agent-picker">' +
          (agent
            ? avatar(agent, 'xs') + '<span data-testid="selected-agent">' + esc(agent.name) + '</span>'
            : '<span data-testid="selected-agent">Choose an agent</span>') +
          icon('chev', 'sm') +
          '</button>'
        : '') +
      (!chat && ui.mode === 'ask'
        ? '<span data-testid="ask-scope">' +
          icon('globe', 'sm') +
          ' Company database + every knowledge base</span>' +
          dbAccessPill()
        : '') +
      '<span data-testid="doc-scope">' +
      plural(scopeDocsFor(agentId).length, 'document') +
      ' in scope</span><span class="spacer"></span><span class="hide-sm">Type / for commands' +
      (chat ? '' : ', @ for agents') +
      (novaOn('palette') ? ', # for companies' : '') +
      '</span><span data-testid="char-count">' +
      draft.length +
      '/' +
      MAX_MSG +
      '</span></div>' +
      '<input type="file" id="composer-file" class="visually-hidden" multiple accept=".txt,.csv,.md,.json,.pdf,.docx,.xlsx" data-testid="input-composer-file" tabindex="-1"></div>'
    );
  }
  function autosize(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
  }

  /* =================== Chat =================== */
  function viewChat(id) {
    const chat = getChat(id);
    if (!chat && ui.goneChats && ui.goneChats[id])
      return viewNotFound('Agent no longer available', agentGoneText(ui.goneChats[id]) + ' This chat can’t continue.');
    if (!chat) return viewNotFound('Chat not found', 'It may have been deleted, or it was a temporary chat.');
    const right =
      '<button class="iconbtn" data-action="pin-chat" data-id="' +
      chat.id +
      '" aria-pressed="' +
      !!chat.pinned +
      '" data-testid="btn-pin-chat" aria-label="' +
      (chat.pinned ? 'Unpin chat' : 'Pin chat') +
      '" title="Pin">' +
      icon('star') +
      '</button>' +
      '<button class="iconbtn" data-action="rename-chat" data-id="' +
      chat.id +
      '" data-testid="btn-rename-chat" aria-label="Rename chat" title="Rename">' +
      icon('edit') +
      '</button>' +
      '<button class="iconbtn" data-action="export-chat" data-id="' +
      chat.id +
      '" data-testid="btn-export-chat" aria-label="Export chat" title="Export as Markdown">' +
      icon('download') +
      '</button>' +
      '<button class="iconbtn" data-action="delete-chat" data-id="' +
      chat.id +
      '" data-testid="btn-delete-chat" aria-label="Delete chat" title="Delete">' +
      icon('trash') +
      '</button>';
    const title =
      '<h1 class="chat-title" data-testid="chat-title">' +
      esc(chat.title) +
      '</h1>' +
      (chat.temp ? '<span class="pill" data-testid="temp-badge">Temporary</span>' : '');
    return (
      topbar(title, right) +
      '<div class="chat-split"><div class="chat-col">' +
      '<div class="thread" id="thread" data-testid="message-list"><div class="thread-inner">' +
      (chat.messages.length
        ? chat.messages.map((m, i) => msgHtml(chat, m, i)).join('')
        : '<div class="chat-empty" data-testid="chat-empty">Ask your first question below.</div>') +
      '</div></div><button class="jump" id="jump" data-action="jump" data-testid="btn-jump-latest" hidden>' +
      icon('down', 'sm') +
      'Jump to latest</button>' +
      '<div class="composer-dock">' +
      composerHtml(chat.id, chat) +
      '<p class="disclaimer">Answers come from uploaded documents. Check figures against the source before using them.</p></div>' +
      '</div>' +
      canvasHtml() +
      '</div>'
    );
  }
  function msgHtml(chat, m, i) {
    const isLast = i === chat.messages.length - 1;
    const busy = !!ui.gen;
    if (m.role === 'user') {
      if (ui.editing === m.id)
        return (
          '<div class="msg user editing" data-testid="message-user" data-message-id="' +
          m.id +
          '"><form class="edit-box" data-form="edit-msg" data-id="' +
          m.id +
          '" novalidate><label for="edit-input" class="visually-hidden">Edit message</label><textarea id="edit-input" name="text" maxlength="' +
          MAX_MSG +
          '" data-testid="input-edit-message">' +
          esc(m.text) +
          '</textarea><div class="err" data-testid="error-edit-message"></div><div class="row-end"><button type="button" class="btn sm" data-action="cancel-edit" data-testid="btn-cancel-edit">Cancel</button><button type="submit" class="btn primary sm" data-testid="btn-save-edit">Save and resend</button></div></form></div>'
        );
      return (
        '<div class="msg user" data-testid="message-user" data-message-id="' +
        m.id +
        '"><div class="bubble" data-testid="user-text">' +
        esc(m.text) +
        '</div><div class="msg-actions hover-only"><button class="iconbtn sm" data-action="copy-msg" data-id="' +
        m.id +
        '" data-testid="btn-copy-user" aria-label="Copy message">' +
        icon('copy') +
        '</button>' +
        (busy
          ? ''
          : '<button class="iconbtn sm" data-action="edit-msg" data-id="' +
            m.id +
            '" data-testid="btn-edit-message" aria-label="Edit message">' +
            icon('edit') +
            '</button>') +
        '</div></div>'
      );
    }
    const agent = getAgent(chat.agentId);
    const showCite = state.settings.showCitations && (!agent || agent.citations !== false);
    const st = m.status || 'done';
    let h =
      '<div class="msg bot" data-testid="message-assistant" data-message-id="' +
      m.id +
      '" data-status="' +
      st +
      '" data-answer-kind="' +
      esc(m.kind || '') +
      '">' +
      '<div class="bot-mark">' +
      (agent ? avatar(agent, 'sm') : logoSvg()) +
      '</div><div class="msg-body"><div class="msg-meta"><span data-testid="message-author">' +
      esc(agent ? agent.name : 'Copilot · all agents') +
      '</span><span class="model-tag' +
      (m.model === 'live' ? ' live' : '') +
      '" data-testid="message-model">' +
      (m.model === 'live' ? 'LIVE' : 'LOCAL') +
      '</span></div>';
    if (st === 'thinking')
      h +=
        '<div class="thinking" data-testid="thinking-indicator">' +
        (m.model === 'live' ? 'Thinking with Nova Live…' : 'Searching the knowledge base…') +
        '</div>';
    if (m.text || st === 'streaming')
      h +=
        '<div class="md" data-testid="answer-text">' +
        md(m.text) +
        (st === 'streaming' ? '<span class="caret" aria-hidden="true"></span>' : '') +
        '</div>';
    if (st === 'done' && showCite && m.excerpts && m.excerpts.length)
      h +=
        '<div class="excerpts" data-testid="answer-excerpts">' +
        m.excerpts
          .map(
            (x) =>
              '<button class="excerpt" data-action="open-source" data-id="' +
              x.docId +
              '" data-value="' +
              x.ci +
              '" data-testid="answer-excerpt"><span class="ex-text">' +
              esc(clip(x.text, 320)) +
              '</span><span class="ex-src" data-testid="excerpt-source">' +
              icon('file', 'sm') +
              esc(x.doc) +
              (x.client ? ' · ' + esc(x.client) : '') +
              '</span></button>',
          )
          .join('') +
        '</div>';
    if (st === 'done' && m.grounding && state.settings.showGrounding)
      h +=
        '<div class="grounding" data-testid="grounding-meter" data-level="' +
        m.grounding.level +
        '"><span class="gbar"><i style="width:' +
        m.grounding.pct +
        '%"></i></span><span>Grounding: <strong data-testid="grounding-level">' +
        m.grounding.level +
        '</strong> · ' +
        plural(m.grounding.passages, 'passage') +
        ' from ' +
        plural(m.grounding.docs, 'document') +
        '</span></div>';
    if (st === 'stopped')
      h += '<div class="note" data-testid="stopped-note">' + icon('stop', 'sm') + 'Response stopped</div>';
    if (st === 'error')
      h +=
        '<div class="note err" data-testid="error-note">' +
        icon('info', 'sm') +
        '<span>' +
        esc(m.error || 'Something went wrong.') +
        '</span><button class="btn sm" data-action="retry" data-id="' +
        m.id +
        '" data-testid="btn-retry">Retry</button></div>';
    if (st === 'done' || st === 'stopped') {
      h +=
        '<div class="msg-actions" data-testid="message-actions"><button class="iconbtn sm" data-action="copy-msg" data-id="' +
        m.id +
        '" data-testid="btn-copy" aria-label="Copy answer" title="Copy">' +
        icon('copy') +
        '</button>' +
        (isLast && !busy
          ? '<button class="iconbtn sm" data-action="regenerate" data-id="' +
            m.id +
            '" data-testid="btn-regenerate" aria-label="Regenerate answer" title="Regenerate">' +
            icon('refresh') +
            '</button>'
          : '') +
        (caps.tts && m.text
          ? '<button class="iconbtn sm" data-action="speak" data-id="' +
            m.id +
            '" data-testid="btn-read-aloud" aria-pressed="' +
            (ui.speaking === m.id) +
            '" aria-label="' +
            (ui.speaking === m.id ? 'Stop reading' : 'Read aloud') +
            '" title="Read aloud">' +
            icon(ui.speaking === m.id ? 'stop' : 'speaker') +
            '</button>'
          : '') +
        '<button class="iconbtn sm" data-action="feedback-up" data-id="' +
        m.id +
        '" aria-pressed="' +
        (m.feedback === 'up') +
        '" data-testid="btn-thumbs-up" aria-label="Helpful" title="Helpful">' +
        icon('thumb') +
        '</button>' +
        '<button class="iconbtn sm" data-action="feedback-down" data-id="' +
        m.id +
        '" aria-pressed="' +
        (m.feedback === 'down') +
        '" data-testid="btn-thumbs-down" aria-label="Not helpful" title="Not helpful">' +
        icon('thumb', 'flip') +
        '</button>' +
        (m.feedback === 'down' && m.feedbackReason
          ? '<span class="fb-note" data-testid="feedback-reason">' + esc(m.feedbackReason) + '</span>'
          : '') +
        '</div>';
      if (isLast && st === 'done' && m.followups && m.followups.length && (!agent || agent.followups !== false))
        h +=
          '<div class="followups" data-testid="followups">' +
          m.followups
            .map(
              (f) =>
                '<button class="chip" data-action="send-text" data-value="' +
                esc(f.text) +
                '" data-testid="followup-chip">' +
                esc(f.label) +
                '</button>',
            )
            .join('') +
          '</div>';
    }
    return h + '</div></div>';
  }
  function patchMsg(chat, msg) {
    if (!(route.name === 'chat' && route.id === chat.id)) return;
    const el = document.querySelector('[data-message-id="' + msg.id + '"]');
    if (!el) return;
    el.outerHTML = msgHtml(chat, msg, chat.messages.indexOf(msg));
    if (ui.stick) {
      const t = $('#thread');
      if (t) t.scrollTop = t.scrollHeight;
    }
  }
  function refreshSpeak() {
    if (route.name === 'chat') render();
  }

  /* =================== Login =================== */
  function viewLogin() {
    const L = ui.login,
      e = L.errors;
    const locked = L.lockUntil > now();
    const secs = Math.ceil((L.lockUntil - now()) / 1000);
    return (
      '<div class="login" data-testid="page-login"><section class="login-art"><div class="aurora" aria-hidden="true"></div><div class="brand-mini">' +
      logoSvg() +
      'ERP Consultant Copilot</div>' +
      '<div><h2>One agent per client. Every answer traced to its source.</h2><ul><li>' +
      icon('bot') +
      'Build agents from charts of accounts, mappings and SOPs</li><li>' +
      icon('spark') +
      'Ask in plain language and get cited answers</li><li>' +
      icon('shield') +
      'Check mapping files for gaps before go-live</li></ul></div><p class="muted" style="font-size:.84rem">Practice environment for QA automation. Data stays in this browser.</p></section>' +
      '<section class="login-form-wrap"><form class="login-form" data-form="login" novalidate data-testid="login-form"><h1 data-testid="page-title">Sign in</h1><p class="muted" style="margin-top:6px">Welcome back. Sign in to your workspace.</p>' +
      (locked
        ? '<div class="banner" role="alert" data-testid="login-lockout">Too many failed attempts. Try again in ' +
          secs +
          ' seconds.</div>'
        : L.banner
          ? '<div class="banner" role="alert" data-testid="login-error-banner">' + esc(L.banner) + '</div>'
          : '') +
      '<label class="lbl" for="login-email">Email</label><input class="inp' +
      (e.email ? ' invalid' : '') +
      '" id="login-email" name="email" type="email" autocomplete="username" value="' +
      esc(L.email) +
      '" aria-invalid="' +
      !!e.email +
      '" aria-describedby="err-email" data-testid="input-email"><div class="err" id="err-email" data-testid="error-email">' +
      esc(e.email || '') +
      '</div>' +
      '<label class="lbl" for="login-password">Password</label><div class="pw-wrap"><input class="inp' +
      (e.password ? ' invalid' : '') +
      '" id="login-password" name="password" type="' +
      (L.showPw ? 'text' : 'password') +
      '" autocomplete="current-password" aria-invalid="' +
      !!e.password +
      '" aria-describedby="err-password" data-testid="input-password"><button type="button" data-action="toggle-password" data-testid="btn-toggle-password" aria-label="' +
      (L.showPw ? 'Hide password' : 'Show password') +
      '">' +
      (L.showPw ? 'Hide' : 'Show') +
      '</button></div>' +
      '<div class="err" id="err-password" data-testid="error-password">' +
      esc(e.password || '') +
      '</div>' +
      (L.capsOn ? '<div class="banner warn" data-testid="caps-lock-warning">Caps Lock is on</div>' : '') +
      '<div class="login-row"><label class="check"><input type="checkbox" name="remember" ' +
      (L.remember ? 'checked' : '') +
      ' data-testid="checkbox-remember"> Keep me signed in</label><button type="button" class="link-btn" data-action="forgot" data-testid="link-forgot-password">Forgot password?</button></div>' +
      '<button type="submit" class="btn primary block" style="margin-top:18px;padding:11px" data-testid="btn-login" ' +
      (L.loading || locked ? 'disabled' : '') +
      '>' +
      (L.loading ? 'Signing in…' : 'Sign in') +
      '</button>' +
      '<div class="hint" data-testid="demo-credentials">Demo login: <code>' +
      DEMO.email +
      '</code> / <code>' +
      DEMO.password +
      '</code></div></form></section></div>'
    );
  }

  /* =================== Agents =================== */
  function agentStats(a) {
    const chats = state.chats.filter((c) => c.agentId === a.id);
    return { docs: agentDocs(a.id).length, chats: chats.length };
  }
  function filteredAgents() {
    const q = ui.agentQ.trim().toLowerCase();
    const l = state.agents.filter(
      (a) =>
        (!q || a.name.toLowerCase().includes(q) || a.client.toLowerCase().includes(q)) &&
        (ui.agentSource === 'all' || a.source === ui.agentSource),
    );
    const s = ui.agentSort;
    l.sort((a, b) =>
      s === 'name'
        ? a.name.localeCompare(b.name)
        : s === 'oldest'
          ? a.createdAt - b.createdAt
          : s === 'docs'
            ? agentDocs(b.id).length - agentDocs(a.id).length
            : b.createdAt - a.createdAt,
    );
    return l;
  }
  function agentGrid() {
    const l = filteredAgents();
    const cards = l
      .map((a) => {
        const s = agentStats(a);
        return (
          '<article class="card agent-card" data-testid="agent-card" data-agent-id="' +
          a.id +
          '"><div class="ac-top">' +
          avatar(a, 'lg') +
          '<div class="ac-id"><h3 data-testid="agent-name" title="' +
          esc(a.name) +
          '">' +
          esc(a.name) +
          '</h3><p data-testid="agent-client" title="' +
          esc(a.client) +
          '">' +
          esc(a.client) +
          '</p></div><button class="iconbtn sm" data-action="pin-agent" data-id="' +
          a.id +
          '" aria-pressed="' +
          isPinned(a) +
          '" data-testid="btn-pin-agent" aria-label="' +
          (isPinned(a) ? 'Unpin agent' : 'Pin agent') +
          '">' +
          icon('star') +
          '</button></div>' +
          '<p class="ac-desc" data-testid="agent-description">' +
          esc(a.description || a.instructions || 'No description yet.') +
          '</p><div class="ac-mig" data-testid="agent-migration"><span>' +
          esc(a.source) +
          '</span>' +
          icon('arrow', 'sm') +
          '<span>' +
          esc(a.target) +
          '</span></div>' +
          '<div class="ac-stats"><span data-testid="agent-doc-count">' +
          plural(s.docs, 'document') +
          '</span><span data-testid="agent-chat-count">' +
          plural(s.chats, 'chat') +
          '</span><span>' +
          (a.tone === 'detailed' ? 'Detailed' : 'Concise') +
          '</span></div>' +
          '<div class="ac-actions"><button class="btn primary sm" data-action="start-agent-chat" data-id="' +
          a.id +
          '" data-testid="btn-chat-agent">' +
          icon('arrow', 'sm') +
          'Chat</button>' +
          (canViewAgent(a)
            ? '<a class="btn sm" href="#agent-' +
              a.id +
              '" data-testid="btn-manage-agent">Manage</a><button class="btn sm ghost" data-action="duplicate-agent" data-id="' +
              a.id +
              '" data-testid="btn-duplicate-agent">Duplicate</button>'
            : '') +
          (canDeleteAgent(a)
            ? '<button class="btn sm ghost danger-text" data-action="delete-agent" data-id="' +
              a.id +
              '" data-testid="btn-delete-agent">Delete</button>'
            : '') +
          '</div></article>'
        );
      })
      .join('');
    return (
      '<span class="count" id="agent-count" data-testid="agent-count">' +
      plural(l.length, 'agent') +
      '</span>' +
      (l.length
        ? '<div class="cards" data-testid="agent-list" style="margin-top:12px">' +
          (canCreateAgent()
            ? '<a class="new-card" href="#create-agent" data-testid="card-new-agent">' +
              icon('plus', 'lg') +
              '<span>Create a new agent</span></a>'
            : '') +
          cards +
          '</div>'
        : '<div class="empty" data-testid="empty-agents" style="margin-top:12px"><h2>' +
          (state.agents.length ? 'No agents match your filters' : 'Create your first client agent') +
          '</h2><p>' +
          (state.agents.length
            ? 'Clear the search or change the source filter.'
            : 'Each agent answers questions from one client’s documents.') +
          '</p>' +
          (state.agents.length
            ? '<button class="btn" data-action="clear-agent-filters" data-testid="btn-clear-filters">Clear filters</button>'
            : '<a class="btn primary" href="#create-agent" data-testid="btn-create-first-agent">Create agent</a>') +
          '</div>')
    );
  }
  function viewAgents() {
    return (
      topbar('') +
      '<div class="page" data-testid="page-agents"><div class="page-inner"><div class="page-head"><div><h1 data-testid="page-title">Agents</h1><p>One agent per client implementation. Each one answers from its own chart of accounts, mappings and SOPs.</p></div>' +
      (canCreateAgent()
        ? '<a class="btn primary" href="#create-agent" data-testid="btn-new-agent">' +
          icon('plus', 'sm') +
          'New agent</a>'
        : '') +
      '</div>' +
      '<div class="toolbar"><label for="agent-search" class="visually-hidden">Search agents</label><input class="inp grow" type="search" id="agent-search" placeholder="Search by agent or client" value="' +
      esc(ui.agentQ) +
      '" data-testid="input-search-agents">' +
      '<label for="agent-source" class="visually-hidden">Source system</label><select class="inp" id="agent-source" data-testid="select-source-filter"><option value="all">All source systems</option>' +
      SOURCES.map((s) => '<option' + (ui.agentSource === s ? ' selected' : '') + '>' + s + '</option>').join('') +
      '</select>' +
      '<label for="agent-sort" class="visually-hidden">Sort</label><select class="inp" id="agent-sort" data-testid="select-sort-agents"><option value="newest"' +
      (ui.agentSort === 'newest' ? ' selected' : '') +
      '>Newest first</option><option value="oldest"' +
      (ui.agentSort === 'oldest' ? ' selected' : '') +
      '>Oldest first</option><option value="name"' +
      (ui.agentSort === 'name' ? ' selected' : '') +
      '>Name A–Z</option><option value="docs"' +
      (ui.agentSort === 'docs' ? ' selected' : '') +
      '>Most documents</option></select></div>' +
      '<div id="agent-grid">' +
      agentGrid() +
      '</div></div></div>'
    );
  }

  /* Shared agent fields */
  function fieldErr(e, k, tid) {
    return '<div class="err" data-testid="' + tid + '">' + esc(e[k] || '') + '</div>';
  }
  function basicsFields(v, e, p) {
    return (
      '<label class="lbl" for="' +
      p +
      '-name">Agent name</label><input class="inp' +
      (e.name ? ' invalid' : '') +
      '" id="' +
      p +
      '-name" name="name" maxlength="80" value="' +
      esc(v.name || '') +
      '" placeholder="e.g. Acme Manufacturing Copilot" data-testid="input-agent-name">' +
      fieldErr(e, 'name', 'error-agent-name') +
      '<label class="lbl" for="' +
      p +
      '-client">Client name</label><input class="inp' +
      (e.client ? ' invalid' : '') +
      '" id="' +
      p +
      '-client" name="client" maxlength="80" value="' +
      esc(v.client || '') +
      '" data-testid="input-client-name">' +
      fieldErr(e, 'client', 'error-client-name') +
      '<div class="grid2"><div><label class="lbl" for="' +
      p +
      '-source">Source system</label><select class="inp' +
      (e.source ? ' invalid' : '') +
      '" id="' +
      p +
      '-source" name="source" data-testid="select-source"><option value="">Select source system</option>' +
      SOURCES.map((s) => '<option' + (v.source === s ? ' selected' : '') + '>' + s + '</option>').join('') +
      '</select>' +
      fieldErr(e, 'source', 'error-source') +
      '</div>' +
      '<div><label class="lbl" for="' +
      p +
      '-target">Target ERP</label><select class="inp" id="' +
      p +
      '-target" name="target" data-testid="select-target">' +
      TARGETS.map((s) => '<option' + ((v.target || 'NetSuite') === s ? ' selected' : '') + '>' + s + '</option>').join(
        '',
      ) +
      '</select></div></div>' +
      '<span class="lbl">Color</span><div class="swatches" role="radiogroup" aria-label="Agent color">' +
      COLORS.map(
        (c) =>
          '<label class="swatch" title="' +
          c.label +
          '"><input type="radio" name="color" value="' +
          c.id +
          '" ' +
          ((v.color || 'cyan') === c.id ? 'checked' : '') +
          ' aria-label="' +
          c.label +
          '" data-testid="color-' +
          c.id +
          '"><span style="--c:' +
          c.hex +
          '"></span></label>',
      ).join('') +
      '</div>'
    );
  }
  function behaviorFields(v, e, p) {
    return (
      '<label class="lbl" for="' +
      p +
      '-desc">Short description <span class="opt">(optional)</span></label><textarea class="inp' +
      (e.description ? ' invalid' : '') +
      '" id="' +
      p +
      '-desc" name="description" maxlength="300" rows="2" data-counter="' +
      p +
      '-desc-c" data-max="300" data-testid="input-description" style="min-height:60px">' +
      esc(v.description || '') +
      '</textarea><div class="help"><span>Used to draft instructions.</span><span id="' +
      p +
      '-desc-c" data-testid="description-count">' +
      (v.description || '').length +
      '/300</span></div>' +
      fieldErr(e, 'description', 'error-description') +
      '<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:10px"><label class="lbl" for="' +
      p +
      '-ins">Instructions</label><button type="button" class="btn sm" data-action="gen-instructions" data-value="' +
      p +
      '" data-testid="btn-generate-instructions" ' +
      (ui.genLoading ? 'disabled' : '') +
      '>' +
      icon('wand', 'sm') +
      (ui.genLoading ? 'Generating…' : 'Generate with AI') +
      '</button></div>' +
      '<textarea class="inp' +
      (e.instructions ? ' invalid' : '') +
      '" id="' +
      p +
      '-ins" name="instructions" maxlength="1000" rows="6" data-counter="' +
      p +
      '-ins-c" data-max="1000" data-testid="input-instructions">' +
      esc(v.instructions || '') +
      '</textarea><div class="help"><span>Tell the agent what to focus on and how to answer.</span><span id="' +
      p +
      '-ins-c" data-testid="instructions-count">' +
      (v.instructions || '').length +
      '/1000</span></div>' +
      fieldErr(e, 'instructions', 'error-instructions') +
      '<span class="lbl">Answer style</span><div class="radios"><label><input type="radio" name="tone" value="concise" ' +
      (v.tone !== 'detailed' ? 'checked' : '') +
      ' data-testid="radio-tone-concise"> Concise (up to 3 excerpts)</label><label><input type="radio" name="tone" value="detailed" ' +
      (v.tone === 'detailed' ? 'checked' : '') +
      ' data-testid="radio-tone-detailed"> Detailed (up to 5 excerpts)</label></div>' +
      '<label class="lbl" for="' +
      p +
      '-cr">Creativity <span class="opt" id="' +
      p +
      '-cr-v" data-testid="creativity-value">' +
      (v.creativity != null ? v.creativity : 20) +
      '</span></label><input type="range" id="' +
      p +
      '-cr" name="creativity" min="0" max="100" step="5" value="' +
      (v.creativity != null ? v.creativity : 20) +
      '" data-out="' +
      p +
      '-cr-v" data-testid="slider-creativity"><div class="help"><span>Literal</span><span>Exploratory (Nova Live only)</span></div>' +
      '<div style="margin-top:10px">' +
      switchRow(
        'kbOnly',
        'Answer only from the knowledge base',
        'When off, the agent can give general guidance if documents don’t cover a question.',
        v.kbOnly !== false,
        'switch-kb-only',
      ) +
      switchRow(
        'citations',
        'Show sources with every answer',
        'Displays the cited excerpts under each answer.',
        v.citations !== false,
        'switch-citations',
      ) +
      switchRow(
        'followups',
        'Suggest follow-up questions',
        'Shows up to 3 suggested next questions.',
        v.followups !== false,
        'switch-followups',
      ) +
      '</div>'
    );
  }
  function switchRow(name, title, desc, checked, tid, action) {
    return (
      '<div class="switch-row"><div class="sr-text"><span>' +
      title +
      '</span><small>' +
      desc +
      '</small></div><span class="switch"><input type="checkbox" role="switch" name="' +
      name +
      '" ' +
      (checked ? 'checked' : '') +
      (action ? ' data-action="' + action + '"' : '') +
      ' aria-label="' +
      esc(title) +
      '" data-testid="' +
      tid +
      '"><span></span></span></div>'
    );
  }
  function startersFields(v, e, p) {
    const st = (v.starters || []).concat(['', '', '', '']).slice(0, 4);
    return (
      '<span class="lbl">Conversation starters <span class="opt">(optional, up to 4)</span></span>' +
      st
        .map(
          (s, i) =>
            '<input class="inp' +
            (e['starter' + i] ? ' invalid' : '') +
            '" name="starter' +
            i +
            '" maxlength="140" value="' +
            esc(s) +
            '" placeholder="e.g. How are intercompany transfers recorded?" data-testid="input-starter-' +
            (i + 1) +
            '" style="margin-bottom:8px" aria-label="Starter ' +
            (i + 1) +
            '">' +
            fieldErr(e, 'starter' + i, 'error-starter-' + (i + 1)),
        )
        .join('')
    );
  }
  function readAgentForm(form, base) {
    const v = Object.assign({}, base || {});
    const g = (n) => form.elements[n];
    ['name', 'client', 'source', 'target', 'description', 'instructions'].forEach((n) => {
      if (g(n)) v[n] = String(g(n).value || '').trim();
    });
    if (g('color')) {
      const c = form.querySelector('input[name=color]:checked');
      if (c) v.color = c.value;
    }
    if (g('tone')) {
      const t = form.querySelector('input[name=tone]:checked');
      if (t) v.tone = t.value;
    }
    if (g('creativity')) v.creativity = +g('creativity').value;
    ['kbOnly', 'citations', 'followups'].forEach((n) => {
      if (g(n)) v[n] = g(n).checked;
    });
    if (g('starter0')) {
      v.starters = [0, 1, 2, 3].map((i) => String(g('starter' + i).value || '').trim());
    }
    return v;
  }
  function validateAgent(v, id, step) {
    const e = {};
    const all = step == null;
    if (all || step === 0) {
      if (!v.name) e.name = 'Agent name is required';
      else if (v.name.length < 3) e.name = 'Agent name must be at least 3 characters';
      else if (v.name.length > 60) e.name = 'Agent name must be 60 characters or fewer';
      else if (state.agents.some((a) => a.id !== id && a.name.toLowerCase() === v.name.toLowerCase()))
        e.name = 'An agent with this name already exists';
      if (!v.client) e.client = 'Client name is required';
      else if (v.client.length < 2) e.client = 'Client name must be at least 2 characters';
      if (!v.source) e.source = 'Select a source system';
    }
    if (all || step === 1) {
      if (!v.instructions) e.instructions = 'Add instructions, or click Generate with AI';
      else if (v.instructions.length < 20) e.instructions = 'Instructions must be at least 20 characters';
      if ((v.description || '').length > 300) e.description = 'Description must be 300 characters or fewer';
    }
    if (all || step === 2) {
      (v.starters || []).forEach((s, i) => {
        if (s && s.length < 8) e['starter' + i] = 'Starters must be at least 8 characters';
        else if (s && s.length > 120) e['starter' + i] = 'Starters must be 120 characters or fewer';
      });
      const f = (v.starters || []).filter(Boolean).map((s) => s.toLowerCase());
      f.forEach((s, i) => {
        if (f.indexOf(s) !== i)
          e['starter' + v.starters.map((x) => x.toLowerCase()).lastIndexOf(s)] = 'This starter is a duplicate';
      });
    }
    return e;
  }

  /* Builder (wizard) */
  function viewBuilder() {
    if (!ui.builder)
      ui.builder = {
        step: 0,
        values: {
          target: 'NetSuite',
          color: 'cyan',
          tone: 'concise',
          creativity: 20,
          kbOnly: true,
          citations: true,
          followups: true,
          starters: [],
        },
        errors: {},
        files: [],
      };
    const b = ui.builder,
      v = b.values,
      e = b.errors;
    const steps = ['Basics', 'Behavior', 'Knowledge', 'Review'];
    let body = '';
    if (b.step === 0)
      body =
        '<h2>Who is this agent for?</h2><p class="card-sub">Name the agent and the migration it supports.</p>' +
        basicsFields(v, e, 'b');
    else if (b.step === 1)
      body =
        '<h2>How should it answer?</h2><p class="card-sub">Instructions shape every answer. Generate a draft, then edit it.</p>' +
        behaviorFields(v, e, 'b');
    else if (b.step === 2)
      body =
        '<h2>Give it knowledge</h2><p class="card-sub">Add starter questions and upload project documents. You can add more later.</p>' +
        startersFields(v, e, 'b') +
        '<span class="lbl">Documents <span class="opt">(optional)</span></span><label class="dropzone" for="builder-file" id="builder-drop" data-drop="builder" data-testid="builder-dropzone">' +
        icon('upload', 'lg') +
        '<strong>Drop files here or click to browse</strong><small>.txt, .csv, .md, .json up to 1 MB · .pdf, .docx, .xlsx up to 10 MB</small></label><input type="file" id="builder-file" class="visually-hidden" multiple accept=".txt,.csv,.md,.json,.pdf,.docx,.xlsx" data-testid="input-builder-file">' +
        '<div class="queue" data-testid="builder-queue">' +
        b.files
          .map(
            (f, i) =>
              '<div data-testid="queued-file">' +
              icon('file', 'sm') +
              '<span style="flex:1">' +
              esc(f.name) +
              '</span><span class="muted">' +
              fmtSize(f.size) +
              '</span><button type="button" class="iconbtn sm" data-action="unqueue" data-value="' +
              i +
              '" aria-label="Remove ' +
              esc(f.name) +
              '" data-testid="btn-remove-queued">' +
              icon('x') +
              '</button></div>',
          )
          .join('') +
        '</div>';
    else
      body =
        '<h2>Review and create</h2><p class="card-sub">Check the details. You can change everything later in Configuration.</p><dl class="review" data-testid="builder-review"><dt>Agent</dt><dd data-testid="review-name">' +
        esc(v.name) +
        '</dd><dt>Client</dt><dd data-testid="review-client">' +
        esc(v.client) +
        '</dd><dt>Migration</dt><dd data-testid="review-migration">' +
        esc(v.source) +
        ' to ' +
        esc(v.target) +
        '</dd><dt>Answer style</dt><dd>' +
        (v.tone === 'detailed' ? 'Detailed' : 'Concise') +
        ', creativity ' +
        v.creativity +
        '</dd><dt>Instructions</dt><dd>' +
        esc(v.instructions) +
        '</dd><dt>Starters</dt><dd>' +
        esc((v.starters || []).filter(Boolean).join('\n') || 'None') +
        '</dd><dt>Documents</dt><dd data-testid="review-docs">' +
        (b.files.length ? esc(b.files.map((f) => f.name).join(', ')) : 'None') +
        '</dd></dl>';
    return (
      topbar(
        '<a href="#agents" class="btn ghost sm" data-testid="link-back-agents">' + icon('left', 'sm') + 'Agents</a>',
      ) +
      '<div class="page" data-testid="page-builder"><div class="page-inner" style="max-width:760px"><div class="page-head"><div><h1 data-testid="page-title">Create an agent</h1><p>Set up a client agent in four steps.</p></div></div>' +
      '<div class="stepper" data-testid="builder-steps">' +
      steps
        .map(
          (s, i) =>
            '<div class="step' +
            (i < b.step ? ' done' : '') +
            (i === b.step ? ' cur' : '') +
            '" data-testid="builder-step" ' +
            (i === b.step ? 'aria-current="step"' : '') +
            '><span>' +
            (i < b.step ? icon('check', 'sm') : i + 1) +
            '</span>' +
            s +
            '</div>',
        )
        .join('') +
      '</div>' +
      '<form class="card" data-form="builder" novalidate data-testid="builder-form">' +
      body +
      '<div class="row-end" style="margin-top:22px"><button type="button" class="btn ghost" data-action="cancel-builder" data-testid="btn-builder-cancel">Cancel</button>' +
      (b.step > 0
        ? '<button type="button" class="btn" data-action="builder-back" data-testid="btn-builder-back">Back</button>'
        : '') +
      (b.step < 3
        ? '<button type="submit" class="btn primary" data-testid="btn-builder-next">Next</button>'
        : '<button type="submit" class="btn primary" data-testid="btn-builder-create">' +
          icon('check', 'sm') +
          'Create agent</button>') +
      '</div></form></div></div>'
    );
  }

  /* Agent detail */
  // Analytics for an agent. `range` = { from, to } (local midnights, inclusive) limits every figure to
  // that period and sets the chart buckets; without it, everything counts and the chart shows 7 days.
  function agentAnalytics(a, range) {
    const qs = [];
    state.chats
      .filter((c) => c.agentId === a.id)
      .forEach((c) =>
        c.messages.forEach((m, i) => {
          if (m.role === 'assistant') {
            const u = c.messages[i - 1];
            qs.push({
              q: u ? u.text : '',
              ts: m.ts,
              kind: m.kind,
              feedback: m.feedback,
              excerpts: m.excerpts || [],
              chatId: c.id,
            });
          }
        }),
      );
    if (range) {
      const end = addDays(range.to, 1);
      for (let i = qs.length - 1; i >= 0; i--) if (qs[i].ts < range.from || qs[i].ts >= end) qs.splice(i, 1);
    }
    const days = chartBuckets(range || { from: addDays(dayStart(now()), -6), to: dayStart(now()) }).map((b) => ({
      label: b.label,
      title: b.title,
      n: qs.filter((x) => x.ts >= b.from && x.ts < b.to).length,
    }));
    const up = qs.filter((x) => x.feedback === 'up').length,
      down = qs.filter((x) => x.feedback === 'down').length;
    const cites = {};
    qs.forEach((x) =>
      x.excerpts.forEach((e) => {
        cites[e.doc] = (cites[e.doc] || 0) + 1;
      }),
    );
    return {
      qs,
      days,
      up,
      down,
      helpful: up + down ? Math.round((up / (up + down)) * 100) : null,
      gaps: qs.filter((x) => x.kind === 'no-match'),
      answered: qs.filter((x) => x.kind === 'answer').length,
      top: Object.entries(cites)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5),
    };
  }
  /* Analytics period filter: Last 7 / 30 / 90 days, All time, or a custom From-To range. */
  function dayStart(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function addDays(t, n) {
    const d = new Date(t);
    d.setDate(d.getDate() + n);
    return d.getTime();
  }
  const ymd = (t) => {
    const d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return NaN;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 ? d.getTime() : NaN;
  }
  // Chart buckets for a range: one per day up to 31 days, then one per week, then one per month.
  function chartBuckets(r) {
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const end = addDays(r.to, 1);
    let n = 0;
    for (let t = r.from; t < end && n < 4000; t = addDays(t, 1)) n++;
    const out = [];
    const short = (t) => new Date(t).getDate() + ' ' + MON[new Date(t).getMonth()];
    if (n <= 31) {
      for (let t = r.from; t < end; t = addDays(t, 1))
        out.push({
          from: t,
          to: addDays(t, 1),
          label: n <= 7 ? new Date(t).toLocaleDateString(undefined, { weekday: 'short' }) : short(t),
          title: fmtDay(t),
        });
    } else if (n <= 26 * 7) {
      for (let t = r.from; t < end; t = addDays(t, 7)) {
        const to = Math.min(addDays(t, 7), end);
        out.push({ from: t, to, label: short(t), title: 'Week of ' + fmtDay(t) });
      }
    } else {
      let d = new Date(r.from);
      d = new Date(d.getFullYear(), d.getMonth(), 1);
      while (d.getTime() < end) {
        const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
        out.push({
          from: Math.max(d.getTime(), r.from),
          to: Math.min(next.getTime(), end),
          label: MON[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2),
          title: MON[d.getMonth()] + ' ' + d.getFullYear(),
        });
        d = next;
      }
    }
    return out;
  }
  const AN_PERIODS = [
    ['7', 'Last 7 days'],
    ['30', 'Last 30 days'],
    ['90', 'Last 90 days'],
    ['all', 'All time'],
    ['custom', 'Custom range'],
  ];
  // The period chosen on the Analytics tab, as dates. Invalid custom dates keep the last valid range.
  function analyticsRange(a) {
    const A = (ui.an = ui.an || { period: '7', from: '', to: '', err: '', valid: null });
    const today = dayStart(now());
    let range;
    if (A.period === 'custom') {
      range = A.valid || { from: addDays(today, -6), to: today };
    } else if (A.period === 'all') {
      let first = today;
      state.chats.forEach((c) => {
        if (c.agentId === a.id) c.messages.forEach((m) => (first = Math.min(first, dayStart(m.ts || today))));
      });
      range = { from: first, to: today };
    } else range = { from: addDays(today, -((+A.period || 7) - 1)), to: today };
    const label = (AN_PERIODS.find((p) => p[0] === A.period) || AN_PERIODS[0])[1];
    return {
      range,
      title: A.period === 'custom' ? fmtDay(range.from) + ' – ' + fmtDay(range.to) : label,
      from: A.period === 'custom' ? A.from : ymd(range.from),
      to: A.period === 'custom' ? A.to : ymd(range.to),
      err: A.err,
    };
  }
  function analyticsFilter(R) {
    const A = ui.an;
    const today = ymd(now());
    return (
      '<div class="an-range" data-testid="an-range"><div class="an-field"><label class="lbl" for="an-period">Period</label><select class="inp" id="an-period" data-testid="an-period">' +
      AN_PERIODS.map((p) => '<option value="' + p[0] + '"' + (A.period === p[0] ? ' selected' : '') + '>' + p[1] + '</option>').join('') +
      '</select></div><div class="an-field"><label class="lbl" for="an-from">From</label><input class="inp' +
      (R.err ? ' invalid' : '') +
      '" type="date" id="an-from" data-testid="an-from" value="' +
      esc(R.from) +
      '" max="' +
      esc(R.to && R.to < today ? R.to : today) +
      '"' +
      (R.err ? ' aria-invalid="true" aria-describedby="an-range-error"' : '') +
      '></div><div class="an-field"><label class="lbl" for="an-to">To</label><input class="inp' +
      (R.err ? ' invalid' : '') +
      '" type="date" id="an-to" data-testid="an-to" value="' +
      esc(R.to) +
      '" min="' +
      esc(R.from || '') +
      '" max="' +
      today +
      '"' +
      (R.err ? ' aria-invalid="true" aria-describedby="an-range-error"' : '') +
      '></div>' +
      (R.err ? '<div class="err" id="an-range-error" role="alert" data-testid="an-range-error">' + esc(R.err) + '</div>' : '') +
      '</div>'
    );
  }
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || !/^an-(period|from|to)$/.test(t.id) || route.name !== 'agent') return;
    const a = getAgent(route.id);
    if (!a) return;
    const shown = analyticsRange(a);
    const A = ui.an;
    if (t.id === 'an-period') {
      A.period = t.value;
      A.err = '';
      if (A.period === 'custom') {
        A.from = shown.from;
        A.to = shown.to;
        A.valid = shown.range;
      }
    } else {
      if (A.period !== 'custom') {
        A.from = shown.from;
        A.to = shown.to;
        A.valid = shown.range;
        A.period = 'custom';
      }
      A[t.id === 'an-from' ? 'from' : 'to'] = t.value;
      const f = parseYmd(A.from),
        to = parseYmd(A.to);
      if (isNaN(f) || isNaN(to)) A.err = 'Enter both dates.';
      else if (f > to) A.err = 'The From date must be on or before the To date.';
      else if (to > dayStart(now())) A.err = 'The To date can’t be after today.';
      else {
        A.err = '';
        A.valid = { from: f, to };
      }
    }
    render();
  });
  function viewAgent(r) {
    const a = getAgent(r.id);
    if (!a) return viewNotFound('Agent not found', 'It may have been deleted.', ['agents', 'Back to Agents']);
    // Every tab (Overview, Knowledge, Configuration, Analytics) shows the agent's data: owner or admin only.
    if (!canViewAgent(a))
      return viewDenied(
        'You don’t have access to this agent',
        'Only the agent’s owner or an admin can open it. You can still chat with it from the Agents list.',
        ['agents', 'Back to Agents'],
      );
    const docs = agentDocs(a.id);
    const tab = r.tab;
    const tabs = [
      ['overview', 'Overview', 'agent-' + a.id, 'tab-overview'],
      ['knowledge', 'Knowledge', 'agent-' + a.id + '-knowledge', 'tab-knowledge'],
      ['config', 'Configuration', 'agent-' + a.id + '-config', 'tab-config'],
      ['analytics', 'Analytics', 'agent-' + a.id + '-analytics', 'tab-analytics'],
    ];
    let content = '';
    if (tab === 'overview') {
      const an = agentAnalytics(a);
      const own = myChats().filter((c) => c.agentId === a.id);
      const mine = own.length,
        allChats = state.chats.filter((c) => c.agentId === a.id).length;
      const chats = own.sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 5);
      content =
        '<div class="stats" data-testid="agent-stats"><div class="stat"><b data-testid="stat-docs">' +
        docs.length +
        '</b><span>Documents</span></div><div class="stat"><b data-testid="stat-passages">' +
        docs.reduce((s, d) => s + chunkDoc(d).length, 0) +
        '</b><span>Searchable passages</span></div><div class="stat"><b data-testid="stat-chats">' +
        allChats +
        '</b><span>Chats</span></div><div class="stat"><b data-testid="stat-questions">' +
        an.qs.length +
        '</b><span>Questions answered</span></div><div class="stat"><b data-testid="stat-helpful">' +
        (an.helpful == null ? '–' : an.helpful + '%') +
        '</b><span>Rated helpful</span></div></div>' +
        '<div class="two"><div class="stack"><section class="card"><h2>Instructions</h2><p style="white-space:pre-wrap;margin-top:10px;color:var(--muted)" data-testid="agent-instructions">' +
        ((a.instructions || '').trim()
          ? esc(a.instructions)
          : '<span class="muted" data-testid="agent-instructions-empty">No instructions set. Add them in Configuration.</span>') +
        '</p></section><section class="card"><h2>Conversation starters</h2><div class="followups" style="margin-top:12px" data-testid="agent-starters">' +
        ((a.starters || []).length
          ? a.starters
              .map(
                (s) =>
                  '<button class="chip" data-action="agent-starter" data-id="' +
                  a.id +
                  '" data-value="' +
                  esc(s) +
                  '" data-testid="agent-starter-chip">' +
                  esc(s) +
                  '</button>',
              )
              .join('')
          : '<span class="muted">No starters yet. Add them in Configuration.</span>') +
        '</div></section></div>' +
        '<section class="card"><h2>Your recent chats</h2><div class="list-rows" style="margin-top:8px" data-testid="agent-recent-chats">' +
        // The Chats card counts every user's chats; this list shows only the signed-in user's own.
        (allChats > mine
          ? '<p class="muted" data-testid="agent-recent-note" style="font-size:.84rem;margin:0 0 6px">Only your chats are listed here (' +
            mine +
            ' of ' +
            plural(allChats, 'chat') +
            '). Other users’ chats are private to them.</p>'
          : '') +
        (chats.length
          ? chats
              .map(
                (c) =>
                  '<div><a href="#chat-' +
                  c.id +
                  '" style="flex:1">' +
                  esc(c.title) +
                  '</a><span class="muted" style="font-size:.84rem">' +
                  fmtAgo(c.updatedAt) +
                  '</span></div>',
              )
              .join('')
          : '<div class="muted">' + (allChats ? 'You have no chats with this agent yet.' : 'No chats yet.') + '</div>') +
        '</div></section></div>';
    } else if (tab === 'knowledge') content = knowledgePanel(a.id);
    else if (tab === 'config') {
      const c = ui.cfg && ui.cfg.id === a.id ? ui.cfg : { values: a, errors: {} };
      content =
        '<div class="two"><form class="card" data-form="agent-config" data-id="' +
        a.id +
        '" novalidate data-testid="config-form"><h2>Agent settings</h2>' +
        basicsFields(c.values, c.errors, 'c') +
        behaviorFields(c.values, c.errors, 'c') +
        startersFields(c.values, c.errors, 'c') +
        '<div class="row-end" style="margin-top:20px"><button type="button" class="btn" data-action="discard-config" data-testid="btn-discard-config">Discard changes</button><button type="submit" class="btn primary" data-testid="btn-save-config">Save changes</button></div></form>' +
        '<div class="stack"><section class="card"><h2>Duplicate</h2><p class="card-sub">Copy this agent’s settings and documents to start a similar client.</p><button class="btn block" style="margin-top:12px" data-action="duplicate-agent" data-id="' +
        a.id +
        '" data-testid="btn-duplicate-config">' +
        icon('duplicate', 'sm') +
        'Duplicate agent</button></section>' +
        '<section class="card" style="border-color:color-mix(in srgb,var(--danger) 35%,var(--border))"><h2 style="color:var(--danger)">Danger zone</h2><p class="card-sub">Clearing chats keeps the agent and its documents.</p><button class="btn block danger-text" style="margin-top:12px" data-action="clear-agent-chats" data-id="' +
        a.id +
        '" data-testid="btn-clear-agent-chats">Clear all chats</button><p class="card-sub" style="margin-top:14px">Deleting removes the agent, its documents and chats.</p><button class="btn block danger" style="margin-top:10px" data-action="delete-agent" data-id="' +
        a.id +
        '" data-testid="btn-delete-agent-config">Delete agent</button></section></div></div>';
    } else {
      const R = analyticsRange(a);
      const an = agentAnalytics(a, R.range);
      const max = Math.max(1, ...an.days.map((d) => d.n));
      content =
        analyticsFilter(R) +
        '<div class="stats"><div class="stat"><b data-testid="an-total">' +
        an.qs.length +
        '</b><span>Questions</span></div><div class="stat"><b data-testid="an-answered">' +
        an.answered +
        '</b><span>Answered from documents</span></div><div class="stat"><b data-testid="an-gaps">' +
        an.gaps.length +
        '</b><span>Knowledge gaps</span></div><div class="stat"><b data-testid="an-up">' +
        an.up +
        ' / ' +
        an.down +
        '</b><span>Helpful / not helpful</span></div></div>' +
        '<div class="two"><section class="card"><h2>Questions: <span data-testid="an-period-title">' +
        esc(R.title) +
        '</span></h2><div class="bars' +
        (an.days.length > 14 ? ' many' : '') +
        '" data-testid="an-chart">' +
        an.days
          .map(
            (d) =>
              '<div class="bar-col" data-testid="an-bar" title="' +
              esc(d.title + ': ' + plural(d.n, 'question')) +
              '"><b>' +
              d.n +
              '</b><i style="height:' +
              Math.round((d.n / max) * 100) +
              '%"></i><span>' +
              d.label +
              '</span></div>',
          )
          .join('') +
        '</div></section>' +
        '<section class="card"><h2>Most cited documents</h2><div class="list-rows" style="margin-top:8px" data-testid="an-top-docs">' +
        (an.top.length
          ? an.top
              .map(
                (t) =>
                  '<div><span style="flex:1">' + esc(t[0]) + '</span><span class="badge">' + t[1] + '</span></div>',
              )
              .join('')
          : '<div class="muted">No citations yet.</div>') +
        '</div></section></div>' +
        '<section class="card" style="margin-top:14px"><h2>Knowledge gaps</h2><p class="card-sub">Questions the agent couldn’t answer from its documents. Upload a document that covers them.</p><div class="list-rows" style="margin-top:8px" data-testid="an-gap-list">' +
        (an.gaps.length
          ? an.gaps
              .map(
                (g) =>
                  '<div data-testid="an-gap-item"><span style="flex:1">' +
                  esc(g.q) +
                  '</span><a class="btn sm" href="#agent-' +
                  a.id +
                  '-knowledge">Add document</a></div>',
              )
              .join('')
          : '<div class="muted">No gaps found. Every question was answered from documents.</div>') +
        '</div></section>';
    }
    return (
      topbar(
        '<a href="#agents" class="btn ghost sm" data-testid="link-back-agents">' + icon('left', 'sm') + 'Agents</a>',
      ) +
      '<div class="page" data-testid="page-agent"><div class="page-inner">' +
      '<div class="agent-hero">' +
      avatar(a, 'xl') +
      '<div style="flex:1;min-width:220px"><h1 data-testid="agent-title">' +
      esc(a.name) +
      '</h1><p data-testid="agent-subtitle">' +
      esc(a.client) +
      ' · ' +
      esc(a.source) +
      ' to ' +
      esc(a.target) +
      '</p></div><button class="btn" data-action="pin-agent" data-id="' +
      a.id +
      '" aria-pressed="' +
      isPinned(a) +
      '" data-testid="btn-pin-agent-detail">' +
      icon('star', 'sm') +
      (isPinned(a) ? 'Pinned' : 'Pin') +
      '</button><button class="btn primary" data-action="start-agent-chat" data-id="' +
      a.id +
      '" data-testid="btn-start-chat">' +
      icon('arrow', 'sm') +
      'Start chat</button></div>' +
      '<nav class="tabs" role="tablist" aria-label="Agent sections">' +
      tabs
        .map(
          (t) =>
            '<a role="tab" href="#' +
            t[2] +
            '" aria-selected="' +
            (tab === t[0]) +
            '" data-testid="' +
            t[3] +
            '">' +
            t[1] +
            (t[0] === 'knowledge' ? '<span class="badge" data-testid="kb-count">' + docs.length + '</span>' : '') +
            '</a>',
        )
        .join('') +
      '</nav>' +
      content +
      '</div></div>'
    );
  }

  /* =================== Knowledge =================== */
  // Status of a document: Indexed (searchable), No text found (e.g. a scanned PDF) or Failed (with the reason).
  function docStatusCell(d) {
    const st = docStatusOf(d);
    const label = st === 'failed' ? 'Failed' : st === 'empty' ? 'No text found' : 'Indexed';
    const why =
      st === 'failed'
        ? 'Couldn’t index this file: ' + (d.error || 'it couldn’t be read') + '.'
        : st === 'empty'
          ? 'No text could be extracted, so the agent can’t answer from it.'
          : 'Indexed: the agent answers from this document.';
    return (
      '<td data-testid="doc-status"><span class="pill doc-status st-' +
      st +
      '" title="' +
      esc(why) +
      '">' +
      label +
      '</span>' +
      (st === 'failed' ? '<div class="muted doc-status-why">' + esc(d.error || '') + '</div>' : '') +
      '</td>'
    );
  }
  function docTable(docs, opts) {
    if (!docs.length)
      return (
        '<div class="empty" data-testid="empty-docs"><h2>' +
        (opts.filtered ? 'No documents match these filters' : 'No documents yet') +
        '</h2><p>' +
        (opts.filtered
          ? 'Clear the filters to see every document.'
          : 'Upload a chart of accounts, mapping sheet or SOP so the agent can answer questions.') +
        '</p></div>'
      );
    const sel = ui.kb.sel;
    const allSel = opts.selectable && docs.every((d) => sel.has(d.id));
    return (
      '<div class="table-wrap"><table class="tbl" data-testid="doc-table"><thead><tr>' +
      (opts.selectable
        ? '<th><input type="checkbox" data-action="select-all-docs" aria-label="Select all documents" ' +
          (allSel ? 'checked' : '') +
          ' data-testid="checkbox-select-all"></th>'
        : '') +
      '<th>Name</th>' +
      (opts.showAgent ? '<th>Agent</th>' : '') +
      '<th>Type</th><th>Status</th><th>Size</th><th>Passages</th><th>Added</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>' +
      docs
        .map((d) => {
          const a = getAgent(d.agentId);
          return (
            '<tr data-testid="doc-row" data-doc-id="' +
            d.id +
            '">' +
            (opts.selectable
              ? '<td><input type="checkbox" data-action="select-doc" data-id="' +
                d.id +
                '" ' +
                (sel.has(d.id) ? 'checked' : '') +
                ' aria-label="Select ' +
                esc(d.name) +
                '" data-testid="checkbox-doc"></td>'
              : '') +
            '<td class="name" data-testid="doc-name">' +
            esc(d.name) +
            '</td>' +
            (opts.showAgent
              ? '<td data-testid="doc-agent">' + (a ? avatar(a, 'xs') + ' ' + esc(a.client) : '–') + '</td>'
              : '') +
            '<td><span class="type-tag" data-testid="doc-type">' +
            esc(d.type.toUpperCase()) +
            '</span></td>' +
            docStatusCell(d) +
            '<td data-testid="doc-size">' +
            fmtSize(d.size) +
            '</td><td data-testid="doc-chunks">' +
            chunkDoc(d).length +
            '</td><td>' +
            fmtAgo(d.uploadedAt) +
            '</td>' +
            '<td><button class="btn sm ghost" data-action="view-doc" data-id="' +
            d.id +
            '" data-testid="btn-view-doc">View</button><button class="btn sm ghost" data-action="ask-doc" data-id="' +
            d.id +
            '" data-testid="btn-ask-doc">Ask</button><button class="btn sm ghost danger-text" data-action="delete-doc" data-id="' +
            d.id +
            '" data-testid="btn-delete-doc">Delete</button></td></tr>'
          );
        })
        .join('') +
      '</tbody></table></div>'
    );
  }
  function uploadCard(agentId, dropId) {
    if (!agentId) {
      // Only agents this user owns (or every agent, for an admin) can receive uploads.
      const own = state.agents.filter((a) => canViewAgent(a));
      if (!own.some((a) => a.id === ui.kb.uploadAgent)) ui.kb.uploadAgent = (own[0] || {}).id || '';
    }
    if (!canUpload())
      return '<section class="card"><h2>Upload documents</h2><p class="card-sub" data-testid="uploads-disabled">Your admin has turned off document uploads.</p></section>';
    return (
      '<section class="card"><h2>Upload documents</h2>' +
      (agentId
        ? ''
        : '<label class="lbl" for="kb-upload-agent">Upload to agent</label><select class="inp" id="kb-upload-agent" data-testid="select-upload-agent">' +
          state.agents
            .filter((a) => canViewAgent(a))
            .map(
              (a) =>
                '<option value="' +
                a.id +
                '"' +
                (ui.kb.uploadAgent === a.id ? ' selected' : '') +
                '>' +
                esc(a.name) +
                '</option>',
            )
            .join('') +
          '</select>') +
      '<label class="dropzone" for="' +
      dropId +
      '-file" data-drop="' +
      (agentId || 'global') +
      '" data-testid="dropzone">' +
      icon('upload', 'lg') +
      '<strong>Drop files here or click to browse</strong><small>.txt, .csv, .md, .json up to 1 MB · .pdf, .docx, .xlsx up to 10 MB · ' +
      MAX_DOCS +
      ' per agent</small></label>' +
      uploadProgressHtml() +
      '<input type="file" id="' +
      dropId +
      '-file" data-agent="' +
      (agentId || '') +
      '" class="visually-hidden kb-file" multiple accept=".txt,.csv,.md,.json,.pdf,.docx,.xlsx" data-testid="input-file"></section>'
    );
  }
  function pasteCard(agentId) {
    const e = ui.pasteErr || {},
      v = ui.pasteVal || {};
    return (
      '<section class="card"><h2>Add text</h2><form data-form="paste" data-agent="' +
      (agentId || '') +
      '" novalidate data-testid="paste-form"><label class="lbl" for="doc-title">Document title</label><input class="inp' +
      (e.title ? ' invalid' : '') +
      '" id="doc-title" name="title" value="' +
      esc(v.title || '') +
      '" placeholder="e.g. bank_reconciliation_sop" data-testid="input-doc-title">' +
      fieldErr(e, 'title', 'error-doc-title') +
      '<label class="lbl" for="doc-content">Content</label><textarea class="inp' +
      (e.content ? ' invalid' : '') +
      '" id="doc-content" name="content" rows="4" data-testid="input-doc-content">' +
      esc(v.content || '') +
      '</textarea>' +
      fieldErr(e, 'content', 'error-doc-content') +
      '<div class="row-end"><button type="submit" class="btn primary" data-testid="btn-add-doc">Add document</button></div></form></section>'
    );
  }
  function knowledgePanel(agentId) {
    const q = ui.agentKbQ.trim().toLowerCase();
    const all = agentDocs(agentId);
    const docs = all.filter((d) => !q || d.name.toLowerCase().includes(q)).sort((a, b) => b.uploadedAt - a.uploadedAt);
    return (
      '<div class="two" style="margin-bottom:14px">' +
      uploadCard(agentId, 'agent-kb') +
      pasteCard(agentId) +
      '</div><section class="card"><div class="toolbar" style="justify-content:space-between"><h2>Documents (<span data-testid="doc-count">' +
      all.length +
      '</span>)</h2><input class="inp" type="search" id="agent-kb-filter" placeholder="Filter by file name" value="' +
      esc(ui.agentKbQ) +
      '" data-testid="input-doc-filter" aria-label="Filter documents"></div><div id="doc-slot">' +
      docTable(docs, { filtered: !!q }) +
      '</div></section>'
    );
  }
  function globalDocs() {
    const q = ui.kb.q.trim().toLowerCase();
    return state.docs
      .filter(
        (d) =>
          (ui.kb.agent === 'all' || d.agentId === ui.kb.agent) &&
          (!q || d.name.toLowerCase().includes(q) || (d.content || '').toLowerCase().includes(q)),
      )
      .sort((a, b) => b.uploadedAt - a.uploadedAt);
  }
  function viewKnowledge() {
    const docs = globalDocs();
    const n = [...ui.kb.sel].filter((id) => getDoc(id)).length;
    return (
      topbar('') +
      '<div class="page" data-testid="page-knowledge"><div class="page-inner"><div class="page-head"><div><h1 data-testid="page-title">Knowledge</h1><p>Every document across your agents. Agents only answer from their own documents; Ask mode searches all of them.</p></div></div>' +
      '<div class="two" style="margin-bottom:14px">' +
      uploadCard(null, 'global-kb') +
      pasteCard(null) +
      '</div>' +
      '<section class="card"><div class="toolbar"><input class="inp grow" type="search" id="kb-search" placeholder="Search names and content" value="' +
      esc(ui.kb.q) +
      '" data-testid="input-kb-search" aria-label="Search documents"><select class="inp" id="kb-agent-filter" data-testid="select-kb-agent" aria-label="Filter by agent"><option value="all">All agents</option>' +
      state.agents
        .map(
          (a) =>
            '<option value="' +
            a.id +
            '"' +
            (ui.kb.agent === a.id ? ' selected' : '') +
            '>' +
            esc(a.client) +
            '</option>',
        )
        .join('') +
      '</select>' +
      '<span class="count" data-testid="kb-total">' +
      plural(docs.length, 'document') +
      '</span><button class="btn sm danger-text" data-action="bulk-delete" data-testid="btn-bulk-delete" ' +
      (n ? '' : 'disabled') +
      '>' +
      icon('trash', 'sm') +
      'Delete selected (<span data-testid="selected-count">' +
      n +
      '</span>)</button></div>' +
      '<div id="kb-slot">' +
      docTable(docs, { showAgent: true, selectable: true, filtered: !!(ui.kb.q || ui.kb.agent !== 'all') }) +
      '</div></section></div></div>'
    );
  }

  /* =================== AI tools =================== */
  function viewTools(tab) {
    const T = ui.tools;
    if (!getAgent(T.agent)) T.agent = (state.agents[0] || {}).id || '';
    const a = getAgent(T.agent);
    const docs = a ? agentDocs(a.id) : [];
    const tabs = [
      ['mapper', 'Account mapper', 'tools', 'tab-tool-mapper'],
      ['health', 'Mapping health check', 'tools-health', 'tab-tool-health'],
      ['checklist', 'SOP checklist', 'tools-checklist', 'tab-tool-checklist'],
      ['summarize', 'Summarizer', 'tools-summarize', 'tab-tool-summarize'],
    ];
    const agentSel =
      '<label class="lbl" for="tool-agent">Agent</label><select class="inp" id="tool-agent" data-testid="select-tool-agent">' +
      state.agents
        .map(
          (x) =>
            '<option value="' + x.id + '"' + (x.id === T.agent ? ' selected' : '') + '>' + esc(x.name) + '</option>',
        )
        .join('') +
      '</select>';
    const docSel = (id, list, val, tid) =>
      '<label class="lbl" for="' +
      id +
      '">Document</label><select class="inp" id="' +
      id +
      '" data-testid="' +
      tid +
      '"><option value="">Select a document</option>' +
      list
        .map(
          (d) => '<option value="' + d.id + '"' + (d.id === val ? ' selected' : '') + '>' + esc(d.name) + '</option>',
        )
        .join('') +
      '</select>';
    let body = '';
    if (!state.agents.length)
      body =
        '<div class="empty"><h2>Create an agent first</h2><p>Tools work on an agent’s documents.</p><a class="btn primary" href="#create-agent">Create agent</a></div>';
    else if (tab === 'mapper') {
      const r = T.mapResult,
        br = T.batchResult;
      body =
        '<div class="two"><section class="card"><h2>Find the target account</h2><p class="card-sub">Fuzzy-matches a source account against the agent’s chart of accounts mapping.</p><form data-form="mapper" novalidate>' +
        agentSel +
        '<label class="lbl" for="map-q">Source account name</label><input class="inp" id="map-q" name="q" value="' +
        esc(T.mapQ) +
        '" placeholder="e.g. HDFC Current Acct" data-testid="input-map-account"><div class="err" data-testid="error-map-account">' +
        esc(T.mapErr || '') +
        '</div><div class="row-end"><button class="btn primary" data-testid="btn-map-account">' +
        icon('swap', 'sm') +
        'Suggest mapping</button></div></form>' +
        (r
          ? '<div style="margin-top:14px" data-testid="map-result">' +
            (r.length
              ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Source</th><th>Suggested target</th><th>Confidence</th></tr></thead><tbody>' +
                r
                  .map(
                    (x) =>
                      '<tr data-testid="map-row"><td>' +
                      esc(x.source) +
                      '</td><td class="name">' +
                      esc(x.target) +
                      '<div class="muted" style="font-size:.8rem;font-weight:400">' +
                      esc(x.type) +
                      '</div></td><td data-testid="map-confidence">' +
                      x.conf +
                      '%</td></tr>',
                  )
                  .join('') +
                '</tbody></table></div>'
              : '<div class="note" data-testid="map-no-result">No close match found in this agent’s account mappings.</div>') +
            '</div>'
          : '') +
        '</section>' +
        '<section class="card"><h2>Map a list</h2><p class="card-sub">Paste one account per line (up to 50).</p><form data-form="mapper-batch" novalidate><label class="lbl" for="map-batch">Accounts</label><textarea class="inp" id="map-batch" name="batch" rows="6" data-testid="input-map-batch">' +
        esc(T.batch) +
        '</textarea><div class="err" data-testid="error-map-batch">' +
        esc(T.batchErr || '') +
        '</div><div class="row-end">' +
        (br
          ? '<button type="button" class="btn" data-action="copy-batch" data-testid="btn-copy-batch">' +
            icon('copy', 'sm') +
            'Copy as CSV</button>'
          : '') +
        '<button class="btn primary" data-testid="btn-map-batch">Map all</button></div></form>' +
        (br
          ? '<div class="table-wrap" style="margin-top:12px"><table class="tbl" data-testid="batch-result"><thead><tr><th>Input</th><th>Best match</th><th>Target</th><th>Confidence</th></tr></thead><tbody>' +
            br
              .map(
                (x) =>
                  '<tr data-testid="batch-row"><td>' +
                  esc(x.input) +
                  '</td><td>' +
                  esc(x.source || '–') +
                  '</td><td class="name">' +
                  esc(x.target || 'No match') +
                  '</td><td>' +
                  (x.conf ? x.conf + '%' : '–') +
                  '</td></tr>',
              )
              .join('') +
            '</tbody></table></div>'
          : '') +
        '</section></div>';
    } else if (tab === 'health') {
      const csvs = docs.filter((d) => d.type === 'csv');
      const h = T.health;
      body =
        '<div class="two"><section class="card"><h2>Check a mapping file</h2><p class="card-sub">Finds blank cells, duplicate keys and rows with the wrong number of columns.</p><form data-form="health" novalidate>' +
        agentSel +
        docSel('health-doc', csvs, T.healthDoc, 'select-health-doc') +
        '<div class="err" data-testid="error-health-doc">' +
        esc(T.healthErr || '') +
        '</div><div class="row-end"><button class="btn primary" data-testid="btn-run-health">' +
        icon('shield', 'sm') +
        'Run check</button></div></form></section>' +
        '<section class="card" data-testid="health-report">' +
        (h
          ? '<div style="display:flex;gap:18px;align-items:center"><div class="score" style="--p:' +
            h.score +
            '"><b data-testid="health-score">' +
            h.score +
            '</b></div><div><h2 data-testid="health-doc-name">' +
            esc(h.name) +
            '</h2><p class="card-sub">' +
            plural(h.rows, 'row') +
            ' · ' +
            plural(h.cols, 'column') +
            ' · <span data-testid="health-issue-count">' +
            plural(h.issues.length, 'issue') +
            '</span></p></div></div>' +
            (h.issues.length
              ? '<div class="table-wrap" style="margin-top:14px"><table class="tbl"><thead><tr><th>Row</th><th>Severity</th><th>Issue</th></tr></thead><tbody>' +
                h.issues
                  .map(
                    (i) =>
                      '<tr data-testid="health-issue"><td>' +
                      i.row +
                      '</td><td><span class="sev ' +
                      i.sev +
                      '">' +
                      i.sev +
                      '</span></td><td class="wrap">' +
                      esc(i.msg) +
                      '</td></tr>',
                  )
                  .join('') +
                '</tbody></table></div>'
              : '<p class="note" style="margin-top:14px" data-testid="health-clean">' +
                icon('check', 'sm') +
                'No issues found.</p>')
          : '<p class="muted">Run a check to see the report.</p>') +
        '</section></div>';
    } else if (tab === 'checklist') {
      const d = getDoc(T.checkDoc);
      const items = d ? checklistItems(d) : [];
      const done = new Set(d ? state.checklists[d.id] || [] : []);
      const pct = items.length ? Math.round((done.size / items.length) * 100) : 0;
      body =
        '<div class="two"><section class="card"><h2>Turn an SOP into a checklist</h2><p class="card-sub">Each rule in the document becomes an item you can tick off. Progress is saved.</p>' +
        agentSel +
        docSel('check-doc', docs, T.checkDoc, 'select-checklist-doc') +
        '</section>' +
        '<section class="card" data-testid="checklist">' +
        (d
          ? '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2>' +
            esc(d.name) +
            '</h2><button class="btn sm ghost" data-action="reset-checklist" data-id="' +
            d.id +
            '" data-testid="btn-reset-checklist">Reset</button></div><p class="card-sub" data-testid="checklist-progress">' +
            done.size +
            ' of ' +
            items.length +
            ' done (' +
            pct +
            '%)</p><div class="meter" style="margin:10px 0 6px"><i style="width:' +
            pct +
            '%"></i></div>' +
            items
              .map(
                (s, i) =>
                  '<label class="check-item' +
                  (done.has(i) ? ' done' : '') +
                  '" data-testid="checklist-item"><input type="checkbox" data-action="check-item" data-id="' +
                  d.id +
                  '" data-value="' +
                  i +
                  '" ' +
                  (done.has(i) ? 'checked' : '') +
                  '><span>' +
                  esc(s) +
                  '</span></label>',
              )
              .join('')
          : '<p class="muted">Select a document to build its checklist.</p>') +
        '</section></div>';
    } else {
      const s = T.summary;
      body =
        '<div class="two"><section class="card"><h2>Summarize a document</h2><p class="card-sub">Uses Nova Live when it’s selected and available, otherwise an offline summary.</p><form data-form="summarize" novalidate>' +
        agentSel +
        docSel('sum-doc', docs, T.sumDoc, 'select-summary-doc') +
        '<div class="err" data-testid="error-summary-doc">' +
        esc(T.sumErr || '') +
        '</div><div class="row-end"><button class="btn primary" data-testid="btn-summarize" ' +
        (T.sumLoading ? 'disabled' : '') +
        '>' +
        icon('spark', 'sm') +
        (T.sumLoading ? 'Summarizing…' : 'Summarize') +
        '</button></div></form></section>' +
        '<section class="card" data-testid="summary-result">' +
        (s
          ? '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px"><span class="model-tag' +
            (s.live ? ' live' : '') +
            '" data-testid="summary-model">' +
            (s.live ? 'LIVE' : 'LOCAL') +
            '</span><button class="btn sm ghost" data-action="copy-summary" data-testid="btn-copy-summary">' +
            icon('copy', 'sm') +
            'Copy</button></div><div class="md" data-testid="summary-text">' +
            md(s.text) +
            '</div>'
          : '<p class="muted">The summary appears here.</p>') +
        '</section></div>';
    }
    return (
      topbar('') +
      '<div class="page" data-testid="page-tools"><div class="page-inner"><div class="page-head"><div><h1 data-testid="page-title">AI tools</h1><p>Focused helpers for migration work, run on an agent’s documents.</p></div></div><nav class="tabs" role="tablist" aria-label="Tools">' +
      tabs
        .map(
          (t) =>
            '<a role="tab" href="#' +
            t[2] +
            '" aria-selected="' +
            (tab === t[0]) +
            '" data-testid="' +
            t[3] +
            '">' +
            t[1] +
            '</a>',
        )
        .join('') +
      '</nav>' +
      body +
      '</div></div>'
    );
  }

  /* =================== Prompts =================== */
  function viewPrompts() {
    const q = ui.prompts.q.trim().toLowerCase();
    const list = state.prompts
      .filter(
        (p) =>
          (ui.prompts.cat === 'all' || p.category === ui.prompts.cat) &&
          (!q || p.title.toLowerCase().includes(q) || p.text.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.createdAt - a.createdAt);
    return (
      topbar('') +
      '<div class="page" data-testid="page-prompts"><div class="page-inner"><div class="page-head"><div><h1 data-testid="page-title">Prompt library</h1><p>Save questions you ask often and reuse them in any chat.</p></div><button class="btn primary" data-action="new-prompt" data-testid="btn-new-prompt">' +
      icon('plus', 'sm') +
      'New prompt</button></div>' +
      '<div class="toolbar"><input class="inp grow" type="search" id="prompt-search" placeholder="Search prompts" value="' +
      esc(ui.prompts.q) +
      '" data-testid="input-search-prompts" aria-label="Search prompts"><select class="inp" id="prompt-cat" data-testid="select-prompt-category" aria-label="Category"><option value="all">All categories</option>' +
      PROMPT_CATS.map((c) => '<option' + (ui.prompts.cat === c ? ' selected' : '') + '>' + c + '</option>').join('') +
      '</select><span class="count" data-testid="prompt-count">' +
      plural(list.length, 'prompt') +
      '</span></div>' +
      (list.length
        ? '<div class="cards" data-testid="prompt-list">' +
          list
            .map(
              (p) =>
                '<article class="card prompt-card" data-testid="prompt-card" data-prompt-id="' +
                p.id +
                '"><div style="display:flex;justify-content:space-between;gap:10px;align-items:start"><h3 data-testid="prompt-title" style="font-size:1rem">' +
                esc(p.title) +
                '</h3><span class="pill" data-testid="prompt-category">' +
                esc(p.category) +
                '</span></div><p data-testid="prompt-text">' +
                esc(p.text) +
                '</p><div class="ac-actions"><button class="btn primary sm" data-action="use-prompt" data-id="' +
                p.id +
                '" data-testid="btn-use-prompt">Use</button><button class="btn sm" data-action="edit-prompt" data-id="' +
                p.id +
                '" data-testid="btn-edit-prompt">Edit</button><button class="btn sm ghost danger-text" data-action="delete-prompt" data-id="' +
                p.id +
                '" data-testid="btn-delete-prompt">Delete</button></div></article>',
            )
            .join('') +
          '</div>'
        : '<div class="empty" data-testid="empty-prompts"><h2>' +
          (state.prompts.length ? 'No prompts match' : 'No saved prompts yet') +
          '</h2><p>' +
          (state.prompts.length ? 'Try another search or category.' : 'Save a question you ask often.') +
          '</p></div>') +
      '</div></div>'
    );
  }

  /* =================== Scheduled =================== */
  function cadence(s) {
    return s.frequency === 'daily'
      ? 'Every day at ' + s.time
      : s.frequency === 'weekly'
        ? 'Every ' + DAYS[s.day] + ' at ' + s.time
        : 'Monthly on day ' + s.dom + ' at ' + s.time;
  }
  function nextRun(s) {
    const [hh, mm] = String(s.time || '09:00')
      .split(':')
      .map(Number);
    const d = new Date();
    d.setSeconds(0, 0);
    d.setHours(hh, mm);
    const n = new Date();
    if (s.frequency === 'daily') {
      if (d <= n) d.setDate(d.getDate() + 1);
    } else if (s.frequency === 'weekly') {
      d.setDate(d.getDate() + ((+s.day - d.getDay() + 7) % 7));
      if (d <= n) d.setDate(d.getDate() + 7);
    } else {
      d.setDate(+s.dom || 1);
      if (d <= n) d.setMonth(d.getMonth() + 1);
    }
    return d.getTime();
  }
  function viewScheduled() {
    const list = state.schedules.slice().sort((a, b) => b.enabled - a.enabled || nextRun(a) - nextRun(b));
    return (
      topbar('') +
      '<div class="page" data-testid="page-scheduled"><div class="page-inner"><div class="page-head"><div><h1 data-testid="page-title">Scheduled</h1><p>Recurring questions for your agents. Run them on demand here; each run opens as a chat.</p></div><button class="btn primary" data-action="new-schedule" data-testid="btn-new-schedule">' +
      icon('plus', 'sm') +
      'New schedule</button></div>' +
      (list.length
        ? '<div class="stack" data-testid="schedule-list">' +
          list
            .map((s) => {
              const a = getAgent(s.agentId);
              return (
                '<article class="card sched" data-testid="schedule-card" data-schedule-id="' +
                s.id +
                '">' +
                (a ? avatar(a, 'lg') : '') +
                '<div class="s-main"><b data-testid="schedule-question" style="font-weight:500">' +
                esc(s.question) +
                '</b><small data-testid="schedule-cadence">' +
                esc(a ? a.name : 'Deleted agent') +
                ' · ' +
                cadence(s) +
                '</small><small data-testid="schedule-next">' +
                (s.enabled ? 'Next run ' + fmtDate(nextRun(s)) : 'Paused') +
                (s.lastRun ? ' · Last run ' + fmtAgo(s.lastRun) : '') +
                '</small></div>' +
                '<span class="switch" title="' +
                (s.enabled ? 'Pause' : 'Resume') +
                '"><input type="checkbox" role="switch" data-action="toggle-schedule" data-id="' +
                s.id +
                '" ' +
                (s.enabled ? 'checked' : '') +
                ' aria-label="Enabled" data-testid="switch-schedule-enabled"><span></span></span>' +
                '<button class="btn sm" data-action="run-schedule" data-id="' +
                s.id +
                '" data-testid="btn-run-schedule" ' +
                (a ? '' : 'disabled') +
                '>' +
                icon('play', 'sm') +
                'Run now</button><button class="btn sm ghost" data-action="edit-schedule" data-id="' +
                s.id +
                '" data-testid="btn-edit-schedule">Edit</button><button class="btn sm ghost danger-text" data-action="delete-schedule" data-id="' +
                s.id +
                '" data-testid="btn-delete-schedule">Delete</button></article>'
              );
            })
            .join('') +
          '</div>'
        : '<div class="empty" data-testid="empty-schedules"><h2>No schedules yet</h2><p>Schedule a question, like a weekly approval-limit digest.</p><button class="btn primary" data-action="new-schedule" data-testid="btn-new-schedule-empty">New schedule</button></div>') +
      '</div></div>'
    );
  }

  /* =================== Customize =================== */
  function viewCustomize() {
    const s = state.settings;
    const bytes = storageBytes();
    const pct = Math.min(100, Math.round((bytes / (5 * 1048576)) * 100));
    const pe = ui.profileErr || {};
    const capRow = (label, ok, tid) =>
      '<div><span style="flex:1">' +
      label +
      '</span><span class="pill' +
      (ok ? ' accent' : '') +
      '" data-testid="' +
      tid +
      '">' +
      (ok ? 'Available' : 'Not available here') +
      '</span></div>';
    return (
      topbar('') +
      '<div class="page" data-testid="page-customize"><div class="page-inner" style="max-width:900px"><div class="page-head"><div><h1 data-testid="page-title">Customize</h1><p>Profile, appearance, chat behavior and your data.</p></div></div><div class="stack">' +
      '<section class="card"><h2>Profile</h2><form data-form="profile" novalidate data-testid="profile-form"><div class="grid2"><div><label class="lbl" for="pf-name">Display name</label><input class="inp' +
      (pe.name ? ' invalid' : '') +
      '" id="pf-name" name="name" maxlength="60" value="' +
      esc(s.displayName) +
      '" data-testid="input-display-name">' +
      fieldErr(pe, 'name', 'error-display-name') +
      '</div><div><label class="lbl" for="pf-org">Organization</label><input class="inp' +
      (pe.org ? ' invalid' : '') +
      '" id="pf-org" name="org" maxlength="60" value="' +
      esc(s.org) +
      '" data-testid="input-org">' +
      fieldErr(pe, 'org', 'error-org') +
      '</div></div><div class="row-end"><button class="btn primary" data-testid="btn-save-profile">Save profile</button></div></form></section>' +
      '<section class="card"><h2>Appearance</h2><span class="lbl">Theme</span><div class="radios" role="radiogroup">' +
      [
        ['system', 'Match system'],
        ['dark', 'Dark'],
        ['light', 'Light'],
      ]
        .map(
          (t) =>
            '<label><input type="radio" name="theme" value="' +
            t[0] +
            '" data-action="set-setting" data-value="theme" ' +
            (s.theme === t[0] ? 'checked' : '') +
            ' data-testid="theme-' +
            t[0] +
            '"> ' +
            t[1] +
            '</label>',
        )
        .join('') +
      '</div>' +
      '<span class="lbl">Accent color</span><div class="swatches" role="radiogroup" aria-label="Accent color">' +
      ACCENTS.map(
        (c) =>
          '<label class="swatch" title="' +
          c.label +
          '"><input type="radio" name="accent" value="' +
          c.id +
          '" data-action="set-setting" data-value="accent" ' +
          (s.accent === c.id ? 'checked' : '') +
          ' aria-label="' +
          c.label +
          '" data-testid="accent-' +
          c.id +
          '"><span style="--c:' +
          c.hex +
          '"></span></label>',
      ).join('') +
      '</div>' +
      '<label class="lbl" for="set-font">Text size</label><select class="inp" id="set-font" data-setting="font" data-testid="select-font-size" style="max-width:240px"><option value="sm"' +
      (s.font === 'sm' ? ' selected' : '') +
      '>Small</option><option value="md"' +
      (s.font === 'md' ? ' selected' : '') +
      '>Default</option><option value="lg"' +
      (s.font === 'lg' ? ' selected' : '') +
      '>Large</option></select>' +
      '<div style="margin-top:12px">' +
      settingSwitch(
        'reduceMotion',
        'Reduce motion',
        'Turns off animations such as the greeting and typing effects.',
        'switch-reduce-motion',
      ) +
      '</div></section>' +
      '<section class="card"><h2>Chat</h2>' +
      settingSwitch(
        'enterToSend',
        'Send with Enter',
        'When off, use Ctrl+Enter to send and Enter for a new line.',
        'switch-enter-to-send',
      ) +
      settingSwitch(
        'showCitations',
        'Show sources',
        'Displays cited excerpts under answers.',
        'switch-show-citations',
      ) +
      settingSwitch(
        'showGrounding',
        'Show grounding meter',
        'Shows how strongly an answer matches the documents.',
        'switch-show-grounding',
      ) +
      '<div class="grid2"><div><label class="lbl" for="set-speed">Typing speed</label><select class="inp" id="set-speed" data-setting="streamSpeed" data-testid="select-stream-speed"><option value="slow"' +
      (s.streamSpeed === 'slow' ? ' selected' : '') +
      '>Slow</option><option value="normal"' +
      (s.streamSpeed === 'normal' ? ' selected' : '') +
      '>Normal</option><option value="fast"' +
      (s.streamSpeed === 'fast' ? ' selected' : '') +
      '>Fast</option><option value="instant"' +
      (s.streamSpeed === 'instant' ? ' selected' : '') +
      '>Instant</option></select></div>' +
      '<div><label class="lbl" for="set-model">Default model</label><select class="inp" id="set-model" data-setting="defaultModel" data-testid="select-default-model"><option value="local"' +
      (s.defaultModel === 'local' ? ' selected' : '') +
      '>Nova Local (offline, deterministic)</option><option value="live"' +
      (s.defaultModel === 'live' ? ' selected' : '') +
      (caps.sample ? '' : ' disabled') +
      '>Nova Live (AI)' +
      (caps.sample ? '' : ' – not available here') +
      '</option></select></div>' +
      '<div><label class="lbl" for="set-effort">Default effort</label><select class="inp" id="set-effort" data-setting="effort" data-testid="select-default-effort"><option value="low"' +
      (s.effort === 'low' ? ' selected' : '') +
      '>Low</option><option value="medium"' +
      (s.effort === 'medium' ? ' selected' : '') +
      '>Medium</option><option value="high"' +
      (s.effort === 'high' ? ' selected' : '') +
      '>High</option></select></div></div></section>' +
      '<section class="card"><h2>Features in this view</h2><div class="list-rows" style="margin-top:8px" data-testid="capability-list">' +
      capRow('Nova Live (AI answers)', !!caps.sample, 'cap-live') +
      capRow('Voice input', !!caps.dictation, 'cap-voice') +
      capRow('Read aloud', !!caps.tts, 'cap-tts') +
      capRow('File downloads', !!caps.downloads, 'cap-downloads') +
      '</div></section>' +
      '<section class="card"><h2>Usage and data</h2><div class="stats" style="margin-top:12px"><div class="stat"><b data-testid="usage-questions">' +
      state.usage.questions +
      '</b><span>Questions asked</span></div><div class="stat"><b data-testid="usage-live">' +
      state.usage.liveCalls +
      '</b><span>Nova Live answers</span></div><div class="stat"><b data-testid="usage-docs">' +
      state.docs.length +
      '</b><span>Documents</span></div><div class="stat"><b data-testid="usage-chats">' +
      state.chats.length +
      '</b><span>Chats</span></div></div>' +
      '<p class="card-sub">Browser storage used: <span data-testid="storage-used">' +
      fmtSize(bytes) +
      '</span> of about 5 MB</p><div class="meter" style="margin:8px 0 16px"><i style="width:' +
      Math.max(1, pct) +
      '%"></i></div>' +
      '<div class="ac-actions"><button class="btn" data-action="export-data" data-testid="btn-export-data">' +
      icon('download', 'sm') +
      'Export data</button><label class="btn" for="import-file" data-testid="btn-import-data">' +
      icon('upload', 'sm') +
      'Import data</label><input type="file" id="import-file" class="visually-hidden" accept=".json" data-testid="input-import-file"><button class="btn danger-text" data-action="clear-all-chats" data-testid="btn-clear-all-chats">Clear all chats</button>' +
      (isAdmin()
        ? '<button class="btn danger-text" data-action="reset-data" data-testid="btn-reset-data">Reset demo data</button>'
        : '') +
      '</div></section>' +
      '<section class="card"><h2>Keyboard shortcuts</h2>' +
      shortcutsHtml() +
      '</section></div></div></div>'
    );
  }
  function settingSwitch(k, t, d, tid) {
    return (
      '<div class="switch-row"><div class="sr-text"><span>' +
      t +
      '</span><small>' +
      d +
      '</small></div><span class="switch"><input type="checkbox" role="switch" data-action="toggle-setting" data-value="' +
      k +
      '" ' +
      (state.settings[k] ? 'checked' : '') +
      ' aria-label="' +
      esc(t) +
      '" data-testid="' +
      tid +
      '"><span></span></span></div>'
    );
  }
  function shortcutsHtml() {
    return (
      '<div class="list-rows" style="margin-top:8px" data-testid="shortcut-list">' +
      [
        ['Ctrl K', 'Search and commands'],
        ['Ctrl Shift O', 'New chat'],
        ['Ctrl B', 'Collapse or expand the sidebar'],
        ['Ctrl /', 'Show keyboard shortcuts'],
        ['/', 'Focus the message box'],
        ['Enter', 'Send (Shift+Enter for a new line)'],
        ['Esc', 'Close menus and dialogs, or stop editing'],
      ]
        .map(
          (s) =>
            '<div><span style="flex:1">' +
            s[1] +
            '</span><span>' +
            s[0]
              .split(' ')
              .map((k) => '<span class="kbd">' + k + '</span>')
              .join(' ') +
            '</span></div>',
        )
        .join('') +
      '</div>'
    );
  }

  /* =================== Popovers =================== */
  function popItem(action, value, label, opts) {
    opts = opts || {};
    return (
      '<button class="pop-item' +
      (opts.danger ? ' danger' : '') +
      '" data-action="' +
      action +
      '" data-value="' +
      esc(value == null ? '' : value) +
      '" ' +
      (opts.id ? 'data-id="' + opts.id + '" ' : '') +
      (opts.disabled ? 'aria-disabled="true" ' : '') +
      'data-testid="' +
      opts.tid +
      '" role="menuitem">' +
      (opts.icon || '') +
      '<span class="pi-text">' +
      label +
      (opts.sub ? '<small>' + opts.sub + '</small>' : '') +
      '</span>' +
      (opts.checked ? '<span class="chk">' + icon('check', 'sm') + '</span>' : '') +
      '</button>'
    );
  }
  function popContent(p) {
    if (p.kind === 'plus') {
      const r = route;
      const chat = r.name === 'chat' ? getChat(r.id) : null;
      const aid = chat ? chat.agentId : ui.mode === 'agent' ? ui.homeAgent : null;
      return (
        popItem('composer-upload', '', aid ? 'Upload documents to this agent' : 'Upload documents', {
          icon: icon('upload'),
          tid: 'menu-upload',
          sub: aid ? esc((getAgent(aid) || {}).name || '') : 'Pick an agent first',
          disabled: !aid,
        }) +
        popItem('insert-prompt', '', 'Insert a saved prompt', { icon: icon('library'), tid: 'menu-insert-prompt' }) +
        popItem('insert-slash', '', 'Use a command', {
          icon: icon('spark'),
          tid: 'menu-commands',
          sub: '/summarize, /map, /health…',
        })
      );
    }
    if (p.kind === 'model')
      return (
        '<div class="pop-h">Model</div>' +
        popItem('set-model', 'local', 'Nova Local', {
          tid: 'model-local',
          sub: 'Offline and deterministic. Best for automated tests.',
          checked: ui.model === 'local',
        }) +
        popItem('set-model', 'live', 'Nova Live', {
          tid: 'model-live',
          sub: liveAllowed()
            ? 'AI answers grounded in your data. Uses your Claude account.'
            : caps.sample
              ? 'Turned off by your admin'
              : 'Not available in this view',
          checked: ui.model === 'live',
          disabled: !liveAllowed(),
        }) +
        '<div class="pop-sep"></div><div class="pop-h">Effort (Nova Live)</div>' +
        ['low', 'medium', 'high']
          .map((e) =>
            popItem('set-effort', e, { low: 'Low', medium: 'Medium', high: 'High' }[e], {
              tid: 'effort-' + e,
              sub: { low: 'Fastest replies', medium: 'Balanced', high: 'Most thorough, slower' }[e],
              checked: ui.effort === e,
            }),
          )
          .join('')
      );
    if (p.kind === 'nova') return novaPopHtml();
    if (p.kind === 'agent-pick')
      return (
        '<div class="pop-h">Agents</div>' +
        state.agents
          .map((a) =>
            popItem('pick-agent', a.id, esc(a.name), {
              icon: avatar(a, 'xs'),
              tid: 'agent-option',
              sub: plural(agentDocs(a.id).length, 'document'),
              checked: ui.homeAgent === a.id,
            }),
          )
          .join('') +
        '<div class="pop-sep"></div>' +
        popItem('go', 'create-agent', 'Create agent', { icon: icon('plus'), tid: 'agent-option-create' })
      );
    if (p.kind === 'chat-filter')
      return (
        '<div class="pop-h">Show chats from</div>' +
        popItem('set-chat-filter', 'all', 'All chats', { tid: 'filter-all', checked: ui.chatFilter === 'all' }) +
        popItem('set-chat-filter', 'ask', 'Ask mode', {
          icon: icon('globe'),
          tid: 'filter-ask',
          checked: ui.chatFilter === 'ask',
        }) +
        state.agents
          .map((a) =>
            popItem('set-chat-filter', a.id, esc(a.client), {
              icon: avatar(a, 'xs'),
              tid: 'filter-agent',
              checked: ui.chatFilter === a.id,
            }),
          )
          .join('')
      );
    if (p.kind === 'chat-menu') {
      const c = getChat(p.id);
      if (!c) return '';
      return (
        popItem('pin-chat', '', c.pinned ? 'Unpin' : 'Pin', { id: c.id, icon: icon('star'), tid: 'menu-pin-chat' }) +
        popItem('rename-chat', '', 'Rename', { id: c.id, icon: icon('edit'), tid: 'menu-rename-chat' }) +
        popItem('export-chat', '', 'Export as Markdown', {
          id: c.id,
          icon: icon('download'),
          tid: 'menu-export-chat',
        }) +
        '<div class="pop-sep"></div>' +
        popItem('delete-chat', '', 'Delete', { id: c.id, icon: icon('trash'), tid: 'menu-delete-chat', danger: true })
      );
    }
    if (p.kind === 'user-menu')
      return (
        '<div class="pop-h">' +
        esc(session ? session.email : '') +
        '</div>' +
        popItem('go', 'customize', 'Customize', { icon: icon('sliders'), tid: 'menu-customize' }) +
        popItem('show-shortcuts', '', 'Keyboard shortcuts', { icon: icon('keyboard'), tid: 'menu-shortcuts' }) +
        popItem('toggle-theme', '', resolvedDark() ? 'Light theme' : 'Dark theme', {
          icon: icon(resolvedDark() ? 'sun' : 'moon'),
          tid: 'menu-theme',
        }) +
        (isAdmin()
          ? popItem('go', 'admin', 'Admin console', { icon: icon('shield'), tid: 'menu-admin-console' }) +
            popItem('reset-data', '', 'Reset demo data', { icon: icon('refresh'), tid: 'menu-reset-data' })
          : '') +
        '<div class="pop-sep"></div>' +
        popItem('logout', '', 'Log out', { icon: icon('logout'), tid: 'menu-logout', danger: true })
      );
    return '';
  }
  function renderPop() {
    const root = $('#pop-root');
    const p = ui.pop;
    if (!p) {
      root.innerHTML = '';
      return;
    }
    root.innerHTML = '<div class="pop" role="menu" data-testid="popover-' + p.kind + '">' + popContent(p) + '</div>';
    const el = root.firstChild,
      anchor = p.anchor;
    const w = el.offsetWidth,
      h = el.offsetHeight;
    let left = anchor.left,
      top = anchor.bottom + 6;
    if (left + w > innerWidth - 8) left = Math.max(8, anchor.right - w);
    if (top + h > innerHeight - 8) top = Math.max(8, anchor.top - h - 6);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    const first = el.querySelector('.pop-item:not([aria-disabled])');
    if (first && p.kb) first.focus();
  }
  function openPop(kind, el, id) {
    const r = el.getBoundingClientRect();
    if (ui.pop && ui.pop.kind === kind && ui.pop.id === id) {
      ui.pop = null;
    } else ui.pop = { kind, id, anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } };
    renderPop();
  }
  function closePop() {
    if (ui.pop) {
      ui.pop = null;
      renderPop();
    }
  }

  /* =================== Modals =================== */
  // Remembers the control that opened a dialog, so focus can return to it when the dialog closes.
  // The page may re-render while the dialog is open, so a selector is kept as well as the element.
  function rememberModalOpener() {
    if (ui.modal || ui.modalOpener) return;
    const el = document.activeElement;
    if (!el || el === document.body || el.closest('#modal-root')) return;
    const attr = (n) => el.getAttribute(n);
    const q = (n) => '[' + n + '="' + String(attr(n)).replace(/["\\]/g, '\\$&') + '"]';
    let sel = '';
    if (el.id) sel = '#' + CSS.escape(el.id);
    else if (attr('data-testid')) sel = q('data-testid') + (attr('data-id') ? q('data-id') : '');
    else if (attr('data-action')) sel = q('data-action') + (attr('data-id') ? q('data-id') : '');
    ui.modalOpener = { el, sel };
  }
  function restoreModalOpener() {
    const o = ui.modalOpener;
    ui.modalOpener = null;
    if (!o) return;
    const pick = () => {
      if (o.el && o.el.isConnected) return o.el;
      return o.sel ? document.querySelector(o.sel) : null;
    };
    const focusIt = () => {
      // Another dialog opened, or the user has already moved focus somewhere useful.
      if (ui.modal || ui.palette) return;
      const a = document.activeElement;
      if (a && a !== document.body && !a.closest('#modal-root') && a.isConnected) return;
      const el = pick();
      if (el && !el.disabled) el.focus();
    };
    focusIt();
    // If the page re-renders right after closing (e.g. after a save), focus the new copy of the button.
    setTimeout(focusIt, 0);
  }
  function openModal(m) {
    rememberModalOpener();
    ui.modal = m;
    closePop();
    renderModal();
  }
  function closeModal() {
    ui.modal = null;
    renderModal();
  }
  function mHead(title, tid) {
    return (
      '<div class="modal-head"><h2 id="modal-title" data-testid="modal-title">' +
      esc(title) +
      '</h2><button type="button" class="iconbtn sm" data-action="close-modal" aria-label="Close" data-testid="btn-modal-close">' +
      icon('x') +
      '</button></div>'
    );
  }
  function modalHtml(m) {
    const e = m.errors || {},
      v = m.values || {};
    if (m.type === 'confirm')
      return (
        mHead(m.title) +
        '<div class="modal-body pad"><p data-testid="modal-message">' +
        esc(m.message) +
        '</p></div><div class="modal-foot"><button class="btn" data-action="close-modal" data-testid="btn-cancel">' +
        esc(m.cancelLabel || 'Cancel') +
        '</button><button class="btn ' +
        (m.danger ? 'danger' : 'primary') +
        '" data-action="confirm-modal" data-testid="btn-confirm">' +
        esc(m.confirmLabel) +
        '</button></div>'
      );
    if (m.type === 'rename')
      return (
        '<form data-form="rename" novalidate>' +
        mHead('Rename chat') +
        '<div class="modal-body"><label class="lbl" for="rename-input">Chat name</label><input class="inp' +
        (e.title ? ' invalid' : '') +
        '" id="rename-input" name="title" maxlength="100" value="' +
        esc(v.title || '') +
        '" data-testid="input-rename">' +
        fieldErr(e, 'title', 'error-rename') +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="btn-save-rename">Save</button></div></form>'
      );
    if (m.type === 'doc') {
      const d = getDoc(m.id);
      if (!d) return mHead('Document') + '<div class="modal-body pad">This document no longer exists.</div>';
      const a = getAgent(d.agentId);
      return (
        mHead(d.name) +
        '<div class="modal-body pad"><p class="card-sub" style="margin:0 0 12px" data-testid="doc-meta">' +
        esc(a ? a.name : '') +
        ' · ' +
        d.type.toUpperCase() +
        ' · ' +
        fmtSize(d.size) +
        ' · ' +
        plural(chunkDoc(d).length, 'passage') +
        '</p>' +
        (docStatusOf(d) === 'failed'
          ? '<div class="note" data-testid="doc-failed-note">Couldn’t index this file: ' + esc(d.error || 'it couldn’t be read') + '. Delete it and upload a working copy.</div>'
          : docStatusOf(d) === 'empty'
            ? '<div class="note" data-testid="doc-empty-note">No text could be extracted from this file (it may be a scanned image), so the agent can’t answer from it.</div>'
            : '') +
        (m.summary
          ? '<div class="summary-box" data-testid="doc-summary"><div class="md">' + md(m.summary) + '</div></div>'
          : '') +
        chunkDoc(d)
          .map(
            (c, i) =>
              '<pre class="passage' +
              (i === m.hl ? ' hl' : '') +
              '" id="passage-' +
              i +
              '" data-testid="doc-passage">' +
              esc(c) +
              '</pre>',
          )
          .join('') +
        '</div>' +
        '<div class="modal-foot"><button class="btn" data-action="copy-doc" data-id="' +
        d.id +
        '" data-testid="btn-copy-doc">' +
        icon('copy', 'sm') +
        'Copy</button><button class="btn" data-action="summarize-doc" data-id="' +
        d.id +
        '" data-testid="btn-summarize-doc" ' +
        (m.loading ? 'disabled' : '') +
        '>' +
        icon('spark', 'sm') +
        (m.loading ? 'Summarizing…' : 'Summarize') +
        '</button><button class="btn primary" data-action="ask-doc" data-id="' +
        d.id +
        '" data-testid="btn-ask-about-doc">Ask about this document</button></div>'
      );
    }
    if (m.type === 'prompt')
      return (
        '<form data-form="prompt" data-id="' +
        (m.id || '') +
        '" novalidate>' +
        mHead(m.id ? 'Edit prompt' : 'New prompt') +
        '<div class="modal-body"><label class="lbl" for="pr-title">Title</label><input class="inp' +
        (e.title ? ' invalid' : '') +
        '" id="pr-title" name="title" maxlength="80" value="' +
        esc(v.title || '') +
        '" data-testid="input-prompt-title">' +
        fieldErr(e, 'title', 'error-prompt-title') +
        '<label class="lbl" for="pr-cat">Category</label><select class="inp" id="pr-cat" name="category" data-testid="select-prompt-cat">' +
        PROMPT_CATS.map((c) => '<option' + (v.category === c ? ' selected' : '') + '>' + c + '</option>').join('') +
        '</select>' +
        '<label class="lbl" for="pr-text">Prompt</label><textarea class="inp' +
        (e.text ? ' invalid' : '') +
        '" id="pr-text" name="text" rows="5" maxlength="1000" data-counter="pr-text-c" data-max="1000" data-testid="input-prompt-text">' +
        esc(v.text || '') +
        '</textarea><div class="help"><span></span><span id="pr-text-c" data-testid="prompt-text-count">' +
        (v.text || '').length +
        '/1000</span></div>' +
        fieldErr(e, 'text', 'error-prompt-text') +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="btn-save-prompt">' +
        (m.id ? 'Save changes' : 'Save prompt') +
        '</button></div></form>'
      );
    if (m.type === 'schedule')
      return (
        '<form data-form="schedule" data-id="' +
        (m.id || '') +
        '" novalidate>' +
        mHead(m.id ? 'Edit schedule' : 'New schedule') +
        '<div class="modal-body">' +
        '<label class="lbl" for="sc-agent">Agent</label><select class="inp' +
        (e.agentId ? ' invalid' : '') +
        '" id="sc-agent" name="agentId" data-testid="select-schedule-agent"><option value="">Select an agent</option>' +
        state.agents
          .map(
            (a) =>
              '<option value="' +
              a.id +
              '"' +
              (v.agentId === a.id ? ' selected' : '') +
              '>' +
              esc(a.name) +
              '</option>',
          )
          .join('') +
        '</select>' +
        fieldErr(e, 'agentId', 'error-schedule-agent') +
        '<label class="lbl" for="sc-q">Question</label><textarea class="inp' +
        (e.question ? ' invalid' : '') +
        '" id="sc-q" name="question" rows="3" maxlength="500" data-testid="input-schedule-question">' +
        esc(v.question || '') +
        '</textarea>' +
        fieldErr(e, 'question', 'error-schedule-question') +
        '<div class="grid2"><div><label class="lbl" for="sc-freq">Frequency</label><select class="inp" id="sc-freq" name="frequency" data-action-change="sched-freq" data-testid="select-schedule-frequency">' +
        [
          ['daily', 'Daily'],
          ['weekly', 'Weekly'],
          ['monthly', 'Monthly'],
        ]
          .map(
            (f) =>
              '<option value="' + f[0] + '"' + (v.frequency === f[0] ? ' selected' : '') + '>' + f[1] + '</option>',
          )
          .join('') +
        '</select></div>' +
        '<div><label class="lbl" for="sc-time">Time</label><input class="inp' +
        (e.time ? ' invalid' : '') +
        '" type="time" id="sc-time" name="time" value="' +
        esc(v.time || '') +
        '" data-testid="input-schedule-time">' +
        fieldErr(e, 'time', 'error-schedule-time') +
        '</div></div>' +
        (v.frequency === 'weekly'
          ? '<label class="lbl" for="sc-day">Day of week</label><select class="inp" id="sc-day" name="day" data-testid="select-schedule-day">' +
            DAYS.map(
              (d, i) => '<option value="' + i + '"' + (+v.day === i ? ' selected' : '') + '>' + d + '</option>',
            ).join('') +
            '</select>'
          : '') +
        (v.frequency === 'monthly'
          ? '<label class="lbl" for="sc-dom">Day of month</label><input class="inp' +
            (e.dom ? ' invalid' : '') +
            '" type="number" min="1" max="28" id="sc-dom" name="dom" value="' +
            esc(v.dom || 1) +
            '" data-testid="input-schedule-dom">' +
            fieldErr(e, 'dom', 'error-schedule-dom')
          : '') +
        '<label class="check" style="margin-top:14px"><input type="checkbox" name="enabled" ' +
        (v.enabled !== false ? 'checked' : '') +
        ' data-testid="checkbox-schedule-enabled"> Enabled</label></div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="btn-save-schedule">' +
        (m.id ? 'Save changes' : 'Create schedule') +
        '</button></div></form>'
      );
    if (m.type === 'feedback')
      return (
        '<form data-form="feedback" data-id="' +
        m.id +
        '" novalidate>' +
        mHead('What went wrong?') +
        '<div class="modal-body"><p class="card-sub" style="margin-top:12px">Your feedback helps improve this agent’s documents and instructions.</p><div role="radiogroup" aria-label="Reason" style="margin-top:8px">' +
        [
          'Incorrect information',
          'Missing or wrong source',
          'Didn’t answer the question',
          'Too long or unclear',
          'Other',
        ]
          .map(
            (r, i) =>
              '<label class="check"><input type="radio" name="reason" value="' +
              esc(r) +
              '" ' +
              (v.reason === r ? 'checked' : '') +
              ' data-testid="feedback-reason-' +
              (i + 1) +
              '"> ' +
              r +
              '</label>',
          )
          .join('') +
        '</div>' +
        fieldErr(e, 'reason', 'error-feedback-reason') +
        '<label class="lbl" for="fb-comment">Comment <span class="opt">(required for Other)</span></label><textarea class="inp' +
        (e.comment ? ' invalid' : '') +
        '" id="fb-comment" name="comment" rows="3" maxlength="300" data-testid="input-feedback-comment">' +
        esc(v.comment || '') +
        '</textarea>' +
        fieldErr(e, 'comment', 'error-feedback-comment') +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="btn-submit-feedback">Send feedback</button></div></form>'
      );
    if (m.type === 'prompt-picker') {
      const q = (m.q || '').toLowerCase();
      const list = state.prompts.filter(
        (p) => !q || p.title.toLowerCase().includes(q) || p.text.toLowerCase().includes(q),
      );
      return (
        mHead('Insert a saved prompt') +
        '<div class="modal-body pad"><input class="inp" type="search" id="picker-search" placeholder="Search prompts" value="' +
        esc(m.q || '') +
        '" data-testid="input-picker-search" aria-label="Search prompts"><div class="list-rows" style="margin-top:10px" id="picker-list">' +
        (list.length
          ? list
              .map(
                (p) =>
                  '<div><button class="pop-item" data-action="pick-prompt" data-id="' +
                  p.id +
                  '" data-testid="picker-item"><span class="pi-text">' +
                  esc(p.title) +
                  '<small>' +
                  esc(clip(p.text, 90)) +
                  '</small></span></button></div>',
              )
              .join('')
          : '<div class="muted" data-testid="picker-empty">No prompts found.</div>') +
        '</div></div>'
      );
    }
    if (m.type === 'shortcuts')
      return mHead('Keyboard shortcuts') + '<div class="modal-body pad">' + shortcutsHtml() + '</div>';
    if (m.type === 'forgot')
      return (
        '<form data-form="forgot" novalidate>' +
        mHead('Reset your password') +
        '<div class="modal-body"><p class="card-sub" style="margin-top:12px">Enter your work email and we’ll send a reset link.</p><label class="lbl" for="fg-email">Email</label><input class="inp' +
        (e.email ? ' invalid' : '') +
        '" id="fg-email" name="email" type="email" value="' +
        esc(v.email || '') +
        '" data-testid="input-forgot-email">' +
        fieldErr(e, 'email', 'error-forgot-email') +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="btn-send-reset">Send reset link</button></div></form>'
      );
    return '';
  }
  function renderModal() {
    const root = $('#modal-root');
    if (ui.palette) {
      root.innerHTML =
        '<div class="overlay top" data-overlay="1"><div class="modal palette" role="dialog" aria-modal="true" aria-label="Search" data-testid="command-palette"><input id="palette-input" placeholder="Search chats, agents, documents and commands" value="' +
        esc(ui.palette.q) +
        '" data-testid="palette-input" autocomplete="off" aria-label="Search"><div class="pal-list" id="pal-list" role="listbox" data-testid="palette-results">' +
        paletteList() +
        '</div><div class="pal-foot"><span><span class="kbd">↑</span> <span class="kbd">↓</span> move</span><span><span class="kbd">Enter</span> open</span><span><span class="kbd">Esc</span> close</span></div></div></div>';
      const inp = $('#palette-input');
      if (document.activeElement !== inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
      return;
    }
    const m = ui.modal;
    if (!m) {
      const wasOpen = !!root.firstChild;
      root.innerHTML = '';
      if (wasOpen) restoreModalOpener();
      return;
    }
    root.innerHTML =
      '<div class="overlay" data-overlay="1"><div class="modal' +
      (m.type === 'doc' ? ' wide' : '') +
      '" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-testid="modal-' +
      m.type +
      '">' +
      modalHtml(m) +
      '</div></div>';
    const f =
      root.querySelector('.inp.invalid') ||
      root.querySelector('input:not([type=radio]):not([type=checkbox]),textarea') ||
      root.querySelector('.modal-foot .btn.primary,.modal-foot .btn.danger');
    if (f && !m.noFocus) f.focus();
    if (m.type === 'doc' && m.hl != null) {
      const p = document.getElementById('passage-' + m.hl);
      if (p) p.scrollIntoView({ block: 'center' });
    }
  }
  function confirmBox(title, message, confirmLabel, danger, fn) {
    openModal({ type: 'confirm', title, message, confirmLabel, danger, onConfirm: fn });
  }

  /* =================== Command palette =================== */
  function paletteItems() {
    const q = ui.palette.q.trim().toLowerCase();
    const items = [];
    const has = (s) => !q || String(s).toLowerCase().includes(q);
    [
      ['New chat', 'new', 'plus'],
      ['Create agent', 'create-agent', 'bot'],
      ['Agents', 'agents', 'bot'],
      ['Knowledge', 'knowledge', 'book'],
      ['AI tools', 'tools', 'spark'],
      ['Prompt library', 'prompts', 'library'],
      ['Scheduled', 'scheduled', 'clock'],
      ['Customize', 'customize', 'sliders'],
    ].forEach((c) => {
      if (has(c[0])) items.push({ group: 'Go to', label: c[0], icon: c[2], run: () => go(c[1]) });
    });
    if (has('toggle theme') || has('dark') || has('light'))
      items.push({ group: 'Actions', label: 'Toggle theme', icon: 'moon', run: toggleTheme });
    if (has('keyboard shortcuts'))
      items.push({
        group: 'Actions',
        label: 'Keyboard shortcuts',
        icon: 'keyboard',
        run: () => openModal({ type: 'shortcuts' }),
      });
    state.agents
      .filter((a) => has(a.name) || has(a.client))
      .slice(0, 6)
      .forEach((a) =>
        items.push({
          group: 'Agents',
          label: a.name,
          sub: a.client,
          avatar: a,
          // Agents this user can't manage open as a chat instead of their (owner-only) page.
          run: () => {
            if (canViewAgent(a)) return go('agent-' + a.id);
            ui.mode = 'agent';
            ui.homeAgent = a.id;
            go('new');
          },
        }),
      );
    const chats = myChats()
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt);
    chats.forEach((c) => {
      if (items.filter((i) => i.group === 'Chats').length >= (q ? 8 : 5)) return;
      let sub = '';
      if (q && !c.title.toLowerCase().includes(q)) {
        const m = c.messages.find((x) => (x.text || '').toLowerCase().includes(q));
        if (!m) return;
        sub = clip(m.text, 80);
      } else sub = fmtAgo(c.updatedAt);
      items.push({ group: 'Chats', label: c.title, sub, icon: 'chat', run: () => go('chat-' + c.id) });
    });
    if (novaOn('palette')) {
      if (q && DB) {
        try {
          companiesList()
            .filter((c) => has(c[1]) || has(c[0]) || has(c[2]))
            .slice(0, 6)
            .forEach((c) =>
              items.push({
                group: 'Companies',
                label: c[1],
                sub: c[0] + ' · ' + [c[2], c[3]].filter(Boolean).join(' · '),
                icon: 'globe',
                run: () => startChat('Show company ' + c[0]),
              }),
            );
        } catch (e) {}
      }
      NOVA_STYLES.forEach((s) => {
        if (q && (has(s[1]) || has('style') || has('theme') || has('interface')))
          items.push({
            group: 'Nova interface',
            label: 'Style: ' + s[1],
            sub: s[2],
            icon: 'spark',
            run: () => {
              nova().style = s[0];
              save();
              render();
            },
          });
      });
      NOVA_FEATURES.forEach((f) => {
        if (q && (has(f[1]) || has('feature') || has('nova')))
          items.push({
            group: 'Nova interface',
            label: (nova()[f[0]] ? 'Turn off ' : 'Turn on ') + f[1],
            sub: f[2],
            icon: 'sliders',
            run: () => {
              nova()[f[0]] = !nova()[f[0]];
              save();
              render();
            },
          });
      });
      if (isAdmin() && (has('erp data') || has('collections') || has('admin')))
        items.push({ group: 'Go to', label: 'ERP Data (admin)', icon: 'book', run: () => go('admin-database') });
    }
    if (q) {
      state.docs
        .filter((d) => has(d.name))
        .slice(0, 6)
        .forEach((d) =>
          items.push({
            group: 'Documents',
            label: d.name,
            sub: (getAgent(d.agentId) || {}).client,
            icon: 'file',
            run: () => openModal({ type: 'doc', id: d.id }),
          }),
        );
      state.prompts
        .filter((p) => has(p.title))
        .slice(0, 4)
        .forEach((p) =>
          items.push({
            group: 'Prompts',
            label: p.title,
            sub: p.category,
            icon: 'library',
            run: () => usePrompt(p.id),
          }),
        );
    }
    return items;
  }
  function paletteList() {
    const items = paletteItems();
    ui.palette.items = items;
    if (ui.palette.idx >= items.length) ui.palette.idx = Math.max(0, items.length - 1);
    if (!items.length)
      return '<div class="pal-group" data-testid="palette-empty">No results for “' + esc(ui.palette.q) + '”</div>';
    let g = '',
      h = '';
    items.forEach((it, i) => {
      if (it.group !== g) {
        g = it.group;
        h += '<div class="pal-group">' + esc(g) + '</div>';
      }
      h +=
        '<button class="pal-item" role="option" aria-selected="' +
        (i === ui.palette.idx) +
        '" data-action="palette-pick" data-value="' +
        i +
        '" data-testid="palette-item">' +
        (it.avatar ? avatar(it.avatar, 'xs') : icon(it.icon || 'arrow')) +
        '<span class="pi-text">' +
        esc(it.label) +
        (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') +
        '</span></button>';
    });
    return h;
  }
  function updatePalette() {
    const l = $('#pal-list');
    if (l) {
      l.innerHTML = paletteList();
      const s = l.querySelector('[aria-selected="true"]');
      if (s) s.scrollIntoView({ block: 'nearest' });
    }
  }
  function openPalette() {
    closePop();
    ui.modal = null;
    ui.palette = { q: '', idx: 0, items: [] };
    renderModal();
  }
  function closePalette() {
    ui.palette = null;
    renderModal();
  }

  /* =================== Chat engine =================== */
  const chatVisible = (c) => route.name === 'chat' && route.id === c.id;
  function findMsg(id) {
    for (const c of state.chats) {
      const m = c.messages.find((x) => x.id === id);
      if (m) return { chat: c, msg: m };
    }
    return null;
  }
  function startChat(text) {
    text = String(text || '').trim();
    if (!text) return;
    if (ui.gen) {
      toast('Wait for the current answer to finish, or stop it.', 'error');
      return;
    }
    if (text.toLowerCase() === '/clear') {
      ui.draft.home = '';
      render();
      toast('Started a new chat');
      return;
    }
    // Another tab or user may have deleted the chosen agent: check before answering.
    const chosen = ui.homeAgent;
    syncFromStorage();
    if (ui.mode === 'agent' && chosen && !getAgent(chosen) && ui.goneAgents && ui.goneAgents[chosen]) {
      agentGone(chosen, null);
      return;
    }
    if (ui.mode === 'agent' && !getAgent(ui.homeAgent)) {
      toast('Choose an agent first.', 'error');
      return;
    }
    const chat = {
      id: uid('c'),
      agentId: ui.mode === 'agent' ? ui.homeAgent : null,
      title: autoTitle(text),
      ownerId: session.userId,
      temp: ui.temp,
      pinned: false,
      messages: [],
      createdAt: now(),
      updatedAt: now(),
    };
    state.chats.push(chat);
    ui.draft.home = '';
    ui.temp = false;
    history.pushState(null, '', '#chat-' + chat.id);
    sendMessage(chat, text);
  }
  function sendMessage(chat, text) {
    text = String(text || '').trim();
    if (!text) return;
    if (ui.gen) {
      toast('Wait for the current answer to finish, or stop it.', 'error');
      return;
    }
    // Another tab or user may have deleted this agent or chat: check before answering.
    syncFromStorage();
    if (chat.agentId && !getAgent(chat.agentId)) {
      agentGone(chat.agentId, chat.id);
      return;
    }
    if (!chat.temp && !getChat(chat.id)) {
      toast('This chat was deleted in another tab.', 'error');
      render();
      return;
    }
    if (text.length > MAX_MSG) {
      toast('Messages can be up to 2,000 characters.', 'error');
      return;
    }
    if (text.toLowerCase() === '/clear') {
      ui.draft[chat.id] = '';
      go('new');
      toast('Started a new chat');
      return;
    }
    chat.messages.push({ id: uid('m'), role: 'user', text, ts: now() });
    if (chat.messages.filter((m) => m.role === 'user').length === 1 && !chat.renamed) chat.title = autoTitle(text);
    chat.updatedAt = now();
    ui.draft[chat.id] = '';
    ui.stick = true;
    ui.slash = null;
    respond(chat, text);
  }
  function respond(chat, text) {
    const useLive = ui.model === 'live' && !!caps.sample && !text.startsWith('/');
    const msg = {
      id: uid('m'),
      role: 'assistant',
      text: '',
      status: 'thinking',
      model: useLive ? 'live' : 'local',
      ts: now(),
      excerpts: [],
      feedback: null,
    };
    chat.messages.push(msg);
    chat.updatedAt = now();
    state.usage.questions++;
    ui.gen = { chatId: chat.id, msgId: msg.id, timer: null, ctl: null };
    save();
    render();
    if (useLive) {
      runLive(chat, msg, text);
      return;
    }
    const ans = text.startsWith('/') ? runCommand(chat, text) : localAnswer(chat, text);
    msg.kind = ans.kind;
    msg.excerpts = ans.excerpts || [];
    msg.grounding = ans.grounding || null;
    msg.followups = ans.followups || (ans.kind === 'tool' ? [] : buildFollowups(chat, getAgent(chat.agentId), null));
    ui.gen.timer = setTimeout(() => streamLocal(chat, msg, ans.text), 450);
  }
  function streamLocal(chat, msg, full) {
    if (!ui.gen || ui.gen.msgId !== msg.id) return;
    const step = { slow: 2, normal: 6, fast: 18, instant: 1e9 }[state.settings.streamSpeed] || 6;
    if (state.settings.reduceMotion || step >= 1e9) {
      msg.text = full;
      finishGen(chat, msg);
      return;
    }
    msg.status = 'streaming';
    msg.text = '';
    let pos = 0;
    patchMsg(chat, msg);
    ui.gen.timer = setInterval(() => {
      pos += step;
      msg.text = full.slice(0, pos);
      if (pos >= full.length) {
        clearInterval(ui.gen.timer);
        msg.text = full;
        finishGen(chat, msg);
      } else patchMsg(chat, msg);
    }, 24);
  }
  function finishGen(chat, msg) {
    finishSteps(msg);
    msg.status = 'done';
    ui.gen = null;
    chat.updatedAt = now();
    save();
    if (chatVisible(chat) || route.name === 'new') render();
  }
  function stopGen() {
    const g = ui.gen;
    if (!g) return;
    clearTimeout(g.timer);
    clearInterval(g.timer);
    const chat = getChat(g.chatId);
    const msg = chat && chat.messages.find((m) => m.id === g.msgId);
    if (msg) {
      msg.status = 'stopped';
      msg.followups = [];
    }
    ui.gen = null;
    if (g.ctl)
      try {
        g.ctl.abort();
      } catch (e) {}
    save();
    render();
  }
  async function runLive(chat, msg, q) {
    const agent = getAgent(chat.agentId);
    const docs = scopeDocsFor(chat.agentId);
    const { hits, qn } = search(docs, q);
    const top = hits.slice(0, 6);
    msg.excerpts = top.slice(0, agent && agent.tone === 'detailed' ? 5 : 3).map((h) => excerptOf(h, !agent));
    msg.grounding = grounding(top, qn);
    msg.kind = top.length ? 'answer' : 'no-match';
    const hist = chat.messages
      .filter((m) => m.id !== msg.id && (m.role === 'user' || m.status === 'done'))
      .slice(-9, -1)
      .map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + clip(plain(m.text), 700))
      .join('\n');
    // Agents stay grounded in their client documents; general Chat may also use general knowledge.
    const kbOnly = !!agent && agent.kbOnly !== false;
    const prompt = [
      agent
        ? 'You are "' +
          agent.name +
          '", an ERP implementation assistant for ' +
          agent.client +
          ', supporting a ' +
          agent.source +
          ' to ' +
          agent.target +
          ' migration.'
        : 'You are an ERP implementation assistant answering across several client projects. Name the client when a fact belongs to one.',
      agent && agent.instructions ? 'Agent instructions:\n' + agent.instructions : '',
      'Answer style: ' +
        (agent && agent.tone === 'detailed'
          ? 'detailed, covering every relevant rule'
          : 'concise, 2 to 5 sentences or a short list') +
        '. Creativity ' +
        (agent ? agent.creativity : 20) +
        '/100 (0 means stay literal).',
      'Rules:\n- ' +
        (kbOnly
          ? 'Use ONLY the knowledge excerpts below. If they do not answer the question, say you could not find it in the knowledge base and suggest which document to upload.'
          : 'Prefer the knowledge excerpts below. If they do not cover the question, you may give general ERP guidance, but say clearly it is not from the client documents.') +
        '\n- Cite the source file after each fact in square brackets, for example [tax_code_mapping.csv].\n- Plain text. You may use "- " bullets and simple markdown tables. No headings.',
      'Knowledge excerpts:\n' +
        (top.length
          ? top
              .map(
                (h, i) =>
                  '[' +
                  (i + 1) +
                  '] (' +
                  h.doc.name +
                  (agent ? '' : ', ' + ((getAgent(h.doc.agentId) || {}).client || '')) +
                  ') ' +
                  h.text,
              )
              .join('\n')
          : '(no matching excerpts found)'),
      hist ? 'Conversation so far:\n' + hist : '',
      'User question: ' + q,
    ]
      .filter(Boolean)
      .join('\n\n');
    const ctl = new AbortController();
    if (ui.gen) ui.gen.ctl = ctl;
    try {
      const r = await caps.sample(prompt, {
        signal: ctl.signal,
        modelTier: liveTier(),
        cache: false,
        onText: ({ text }) => {
          if (msg.status === 'stopped') return;
          msg.status = 'streaming';
          msg.text = text;
          patchMsg(chat, msg);
        },
      });
      if (msg.status === 'stopped') return;
      msg.text = r.text;
      state.usage.liveCalls++;
      msg.followups = buildFollowups(chat, agent, top);
      finishGen(chat, msg);
    } catch (err) {
      if (msg.status === 'stopped') return;
      if (err && err.text) msg.text = err.text;
      msg.status = 'error';
      msg.error = liveErrorCopy(err && err.code);
      if (err && err.code === 'not_granted') {
        caps.sample = null;
        ui.model = 'local';
      }
      if (err && err.code === 'sampling_disabled') liveTurnedOff();
      ui.gen = null;
      save();
      if (chatVisible(chat)) render();
    }
  }
  function regenerate(chat) {
    if (ui.gen) return;
    const last = chat.messages[chat.messages.length - 1];
    if (last && last.role === 'assistant') chat.messages.pop();
    const u = chat.messages
      .slice()
      .reverse()
      .find((m) => m.role === 'user');
    if (!u) return;
    ui.stick = true;
    respond(chat, u.text);
  }

  /* =================== Data actions =================== */
  function resetUiRefs() {
    if (!getAgent(ui.homeAgent))
      ui.homeAgent = (state.agents.find((a) => isPinned(a)) || state.agents[0] || {}).id || null;
    if (!getAgent(ui.tools.agent)) {
      ui.tools.agent = (state.agents[0] || {}).id || '';
      ui.tools.mapResult = ui.tools.batchResult = ui.tools.health = ui.tools.summary = null;
      ui.tools.healthDoc = ui.tools.checkDoc = ui.tools.sumDoc = '';
    }
    if (!getAgent(ui.kb.uploadAgent)) ui.kb.uploadAgent = (state.agents[0] || {}).id || '';
    if (ui.kb.agent !== 'all' && !getAgent(ui.kb.agent)) ui.kb.agent = 'all';
    if (ui.chatFilter !== 'all' && ui.chatFilter !== 'ask' && !getAgent(ui.chatFilter)) ui.chatFilter = 'all';
    [...ui.kb.sel].forEach((id) => {
      if (!getDoc(id)) ui.kb.sel.delete(id);
    });
    ui.cfg = null;
  }
  function seedChats() {
    [
      ['acme', 'How does this client handle intercompany transfers?', 2, 'up'],
      ['acme', 'What’s the mapping for Zoho tax codes to NetSuite?', 1, null],
      ['globex', 'How is Customer Type mapped?', 0.4, null],
      ['acme', 'What is the travel expense policy?', 0.2, null],
    ].forEach((sp) => {
      const t = now() - sp[2] * DAY;
      const chat = {
        id: uid('c'),
        agentId: sp[0],
        title: autoTitle(sp[1]),
        ownerId: 'u-user',
        temp: false,
        pinned: false,
        messages: [],
        createdAt: t,
        updatedAt: t,
      };
      chat.messages.push({ id: uid('m'), role: 'user', text: sp[1], ts: t });
      const ans = localAnswer(chat, sp[1]);
      chat.messages.push({
        id: uid('m'),
        role: 'assistant',
        text: ans.text,
        status: 'done',
        model: 'local',
        kind: ans.kind,
        excerpts: ans.excerpts || [],
        grounding: ans.grounding || null,
        followups: ans.followups || [],
        ts: t + 2000,
        feedback: sp[3],
      });
      state.chats.push(chat);
      state.usage.questions++;
    });
  }
  function copyText(t, okMsg) {
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(
      () => toast(okMsg || 'Copied to clipboard'),
      () => toast('Couldn’t copy. Select the text and copy it manually.', 'error'),
    );
  }
  function saveFile(filename, data, okMsg) {
    if (caps.downloads) {
      caps.downloads
        .save({ filename, data })
        .then((r) => {
          if (r && r.status === 'saved') toast(okMsg);
        })
        .catch((e) => {
          if (e && e.code === 'declined') return;
          copyText(data, 'Saving isn’t available here, so the content was copied to your clipboard.');
        });
    } else if (downloadFile(filename, data)) toast(okMsg);
    else copyText(data, 'Downloads aren’t available in this view, so the content was copied to your clipboard.');
  }
  // Saves text as a file through the browser (a temporary download link). False if that isn't possible.
  function downloadFile(filename, data) {
    try {
      const type = /\.csv$/i.test(filename) ? 'text/csv' : /\.sql$/i.test(filename) ? 'application/sql' : 'text/plain';
      const url = URL.createObjectURL(new Blob([data], { type: type + ';charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return true;
    } catch (e) {
      return false;
    }
  }
  function chatMarkdown(c) {
    const a = getAgent(c.agentId);
    let s =
      '# ' + c.title + '\n\n_' + (a ? a.name : 'All agents') + ' · exported ' + new Date().toLocaleString() + '_\n\n';
    c.messages.forEach((m) => {
      s += (m.role === 'user' ? '**You:** ' : '**' + (a ? a.name : 'Copilot') + ':** ') + (m.text || '') + '\n';
      (m.excerpts || []).forEach((x) => {
        s += '> ' + x.text + ' (' + x.doc + ')\n';
      });
      s += '\n';
    });
    return s;
  }
  function deleteChat(id) {
    const c = getChat(id);
    if (!c) return;
    if (ui.gen && ui.gen.chatId === id) stopGen();
    const idx = state.chats.indexOf(c);
    state.chats.splice(idx, 1);
    save();
    if (route.name === 'chat' && route.id === id) go('new');
    else render();
    toast('Chat deleted', 'ok', {
      label: 'Undo',
      fn: () => {
        state.chats.splice(Math.min(idx, state.chats.length), 0, c);
        save();
        render();
        toast('Chat restored');
      },
    });
  }
  function duplicateAgent(id) {
    const a = getAgent(id);
    if (!a) return;
    if (!canViewAgent(a)) {
      toast('Only the agent’s owner or an admin can change this agent.', 'error');
      return;
    }
    let name = 'Copy of ' + a.name,
      n = 2;
    while (state.agents.some((x) => x.name.toLowerCase() === name.toLowerCase()))
      name = 'Copy of ' + a.name + ' (' + n++ + ')';
    const c = Object.assign({}, a, {
      id: uid('a'),
      name,
      pinned: false,
      ownerId: session.userId,
      createdAt: now(),
      starters: (a.starters || []).slice(),
    });
    state.agents.push(c);
    agentDocs(a.id).forEach((d) => state.docs.push(Object.assign({}, d, { id: uid('d'), agentId: c.id })));
    audit('agent_created', 'Agent “' + c.name + '” created as a copy of “' + a.name + '”');
    save();
    render();
    toast('Agent duplicated', 'ok', { label: 'Open', fn: () => go('agent-' + c.id) });
  }
  function deleteAgent(id) {
    const a = getAgent(id);
    if (!a) return;
    const dc = agentDocs(id).length,
      cc = state.chats.filter((c) => c.agentId === id).length;
    confirmBox(
      'Delete agent?',
      '“' +
        a.name +
        '” and its ' +
        plural(dc, 'document') +
        ', ' +
        plural(cc, 'chat') +
        ' and schedules will be deleted. This can’t be undone.',
      'Delete agent',
      true,
      () => {
        if (ui.gen) {
          const gc = getChat(ui.gen.chatId);
          if (gc && gc.agentId === id) stopGen();
        }
        state.agents = state.agents.filter((x) => x.id !== id);
        state.docs = state.docs.filter((d) => d.agentId !== id);
        state.chats = state.chats.filter((c) => c.agentId !== id);
        state.schedules = state.schedules.filter((s) => s.agentId !== id);
        resetUiRefs();
        save();
        const h = location.hash.slice(1);
        if (h.indexOf('agent-' + id) === 0 || (route.name === 'chat' && !getChat(route.id))) go('agents');
        else render();
        toast('Agent deleted');
      },
    );
  }
  /* ---------- Reading uploaded files ----------
     Text files (.txt, .csv, .md, .json) are read as they are. PDF, Word (.docx) and Excel (.xlsx) files
     are read in the browser: their text is extracted and indexed like any other document.
     A file that can't be read is still listed, with the status Failed and the reason. */
  function fileErr(msg) {
    const e = new Error(msg);
    e.userMessage = msg;
    return e;
  }
  // Inflates zlib ('deflate') or raw DEFLATE data with the browser's own decompressor.
  async function inflate(bytes, raw) {
    if (typeof DecompressionStream !== 'function') throw fileErr('can’t be read in this browser');
    const reader = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream(raw ? 'deflate-raw' : 'deflate'))
      .getReader();
    const parts = [];
    let n = 0;
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        parts.push(r.value);
        n += r.value.length;
      }
    } catch (e) {
      // Some PDFs have extra bytes after the compressed data: keep what was decoded.
      if (!n) throw e;
    }
    const out = new Uint8Array(n);
    let o = 0;
    parts.forEach((p) => {
      out.set(p, o);
      o += p.length;
    });
    return out;
  }
  const utf8 = (bytes) => new TextDecoder('utf-8').decode(bytes);
  function latin1(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return s;
  }
  function xmlText(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
      if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
      try {
        return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
      } catch (x) {
        return '';
      }
    });
  }
  // Reads the files `want(name)` asks for from a ZIP archive (.docx and .xlsx files are ZIP archives).
  async function unzip(bytes, want) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    if (eocd < 0) throw fileErr('bad zip');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = {};
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw fileErr('bad zip');
      const method = dv.getUint16(p + 10, true),
        csize = dv.getUint32(p + 20, true),
        nlen = dv.getUint16(p + 28, true),
        elen = dv.getUint16(p + 30, true),
        clen = dv.getUint16(p + 32, true),
        off = dv.getUint32(p + 42, true);
      const name = utf8(bytes.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (!want(name)) continue;
      if (dv.getUint32(off, true) !== 0x04034b50) throw fileErr('bad zip');
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const data = bytes.subarray(start, start + csize);
      if (method === 0) out[name] = data;
      else if (method === 8) out[name] = await inflate(data, true);
    }
    return out;
  }
  // Word: one passage per paragraph; table rows become "cell | cell | cell".
  async function docxText(bytes) {
    const z = await unzip(bytes, (n) => n === 'word/document.xml');
    if (!z['word/document.xml']) throw fileErr('bad docx');
    const rawT = (x) => (x.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, ''));
    const xml = utf8(z['word/document.xml']).replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, (row) => {
      const cells = (row.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || []).map((c) => rawT(c).join(' ').trim());
      return '<w:p><w:r><w:t>' + cells.join(' | ') + '</w:t></w:r></w:p>';
    });
    const paras = [];
    (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).forEach((para) => {
      let t = '';
      para.replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g, (m, x) => {
        t += x != null ? xmlText(x) : m.indexOf('tab') > 0 ? '\t' : '\n';
        return m;
      });
      t = t.trim();
      if (t) paras.push(t);
    });
    return paras.join('\n\n');
  }
  // Excel: every sheet; each row becomes "Header: value | Header: value", like a CSV document.
  async function xlsxText(bytes) {
    const z = await unzip(
      bytes,
      (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n),
    );
    const sheets = Object.keys(z)
      .filter((n) => /^xl\/worksheets\//.test(n))
      .sort((a, b) => +a.match(/(\d+)\.xml$/)[1] - +b.match(/(\d+)\.xml$/)[1]);
    if (!sheets.length) throw fileErr('bad xlsx');
    const tText = (x) =>
      xmlText((x.match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
    const shared = z['xl/sharedStrings.xml']
      ? (utf8(z['xl/sharedStrings.xml']).match(/<si>[\s\S]*?<\/si>/g) || []).map(tText)
      : [];
    const names = z['xl/workbook.xml']
      ? (utf8(z['xl/workbook.xml']).match(/<sheet\b[^>]*>/g) || []).map((s) => xmlText((s.match(/\sname="([^"]*)"/) || [])[1] || ''))
      : [];
    const colIdx = (ref) => {
      let n = 0;
      for (const ch of ref) n = n * 26 + ch.charCodeAt(0) - 64;
      return n - 1;
    };
    const blocks = [];
    sheets.forEach((file, si) => {
      const rows = [];
      (utf8(z[file]).match(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g) || []).forEach((row) => {
        const cells = [];
        (row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []).forEach((c) => {
          const head = c.slice(0, c.indexOf('>'));
          const ref = (head.match(/\sr="([A-Z]+)\d+"/) || [])[1];
          const type = (head.match(/\st="(\w+)"/) || [])[1];
          const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          const val =
            type === 's'
              ? shared[+v] || ''
              : type === 'inlineStr'
                ? tText(c)
                : type === 'b'
                  ? v === '1'
                    ? 'TRUE'
                    : 'FALSE'
                  : v != null
                    ? xmlText(v)
                    : '';
          cells[ref ? colIdx(ref) : cells.length] = String(val).trim();
        });
        const vals = Array.from(cells, (x) => x || '');
        if (vals.some(Boolean)) rows.push(vals);
      });
      if (!rows.length) return;
      const head = rows[0].map((h, i) => h || 'Column ' + (i + 1));
      const lines = rows.length > 1
        ? rows.slice(1).map((r) => head.map((h, i) => h + ': ' + (r[i] || '—')).join(' | '))
        : [head.join(' | ')];
      blocks.push((sheets.length > 1 ? '# ' + (names[si] || 'Sheet ' + (si + 1)) + '\n\n' : '') + lines.join('\n\n'));
    });
    return blocks.join('\n\n');
  }
  // PDF: the text of every page, read from the page content streams (compressed streams included).
  // Fonts with a ToUnicode map are decoded through it. Scanned (image-only) PDFs have no text.
  async function pdfText(bytes) {
    const s = latin1(bytes);
    if (!/%PDF-/.test(s.slice(0, 1024))) throw fileErr('bad pdf');
    if (/\/Encrypt\b/.test(s)) throw fileErr('it’s password-protected');
    const objs = {};
    const re = /(\d+)\s+\d+\s+obj\b/g;
    let m;
    while ((m = re.exec(s))) {
      const start = re.lastIndex;
      const ei = s.indexOf('endobj', start);
      const si = s.indexOf('stream', start);
      if (si >= 0 && (ei < 0 || si < ei)) {
        const dict = s.slice(start, si);
        let ds = si + 6;
        if (s[ds] === '\r') ds++;
        if (s[ds] === '\n') ds++;
        const len = (dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1];
        let end = len != null && s.slice(ds + +len, ds + +len + 40).indexOf('endstream') >= 0 ? ds + +len : -1;
        if (end < 0) end = s.indexOf('endstream', ds);
        if (end < 0) break;
        objs[m[1]] = { dict, raw: s.slice(ds, end) };
        re.lastIndex = end + 9;
      } else {
        objs[m[1]] = { dict: s.slice(start, ei < 0 ? start + 4096 : ei) };
        if (ei >= 0) re.lastIndex = ei + 6;
      }
    }
    if (!Object.keys(objs).length) throw fileErr('bad pdf');
    const decode = async (o) => {
      if (o.text != null || o.raw == null) return o.text;
      const fm = o.dict.match(/\/Filter\s*(?:\[([^\]]*)\]|\/(\w+))/);
      const filters = fm ? (fm[1] != null ? fm[1].match(/\/\w+/g) || [] : ['/' + fm[2]]) : [];
      o.text = '';
      if (!filters.length) o.text = o.raw;
      else if (filters.length === 1 && filters[0] === '/FlateDecode')
        try {
          o.text = latin1(await inflate(Uint8Array.from(o.raw, (c) => c.charCodeAt(0) & 255), false));
        } catch (e) {}
      return o.text;
    };
    // Objects packed inside object streams (fonts are often stored there).
    for (const k of Object.keys(objs)) {
      const o = objs[k];
      if (!/\/Type\s*\/ObjStm/.test(o.dict)) continue;
      const t = await decode(o);
      const first = +((o.dict.match(/\/First\s+(\d+)/) || [])[1] || 0);
      const nums = t.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const from = first + nums[i + 1],
          to = i + 3 < nums.length ? first + nums[i + 3] : t.length;
        if (!objs[nums[i]]) objs[nums[i]] = { dict: t.slice(from, to) };
      }
    }
    // Font resource names (/F1) -> font object -> ToUnicode map.
    const fontByName = {};
    const addFonts = (body) =>
      body.replace(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g, (x, name, num) => {
        if (!(name in fontByName)) fontByName[name] = num;
        return x;
      });
    Object.keys(objs).forEach((k) => {
      const d = objs[k].dict;
      d.replace(/\/Font\s*<<([\s\S]*?)>>/g, (x, body) => addFonts(body));
      d.replace(/\/Font\s+(\d+)\s+\d+\s+R/g, (x, num) => {
        if (objs[num]) addFonts(objs[num].dict);
        return x;
      });
    });
    const cmaps = {};
    for (const name of Object.keys(fontByName)) {
      const f = objs[fontByName[name]];
      const tu = f && (f.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/) || [])[1];
      if (tu && objs[tu]) cmaps[name] = parseCMap(await decode(objs[tu]));
    }
    // Content streams in page order, then any other stream with text.
    const order = [];
    const seen = new Set();
    const walk = (num, depth) => {
      const o = objs[num];
      if (!o || depth > 30 || seen.has('p' + num)) return;
      seen.add('p' + num);
      const kids = o.dict.match(/\/Kids\s*\[([^\]]*)\]/);
      if (kids) (kids[1].match(/(\d+)\s+\d+\s+R/g) || []).forEach((r) => walk(r.split(/\s+/)[0], depth + 1));
      const c = o.dict.match(/\/Contents\s*(?:(\d+)\s+\d+\s+R|\[([^\]]*)\])/);
      if (c) (c[1] ? [c[1]] : (c[2].match(/(\d+)\s+\d+\s+R/g) || []).map((r) => r.split(/\s+/)[0])).forEach((n) => order.push(n));
    };
    const root = (s.match(/\/Root\s+(\d+)\s+\d+\s+R/) || [])[1];
    const pages = root && objs[root] && (objs[root].dict.match(/\/Pages\s+(\d+)\s+\d+\s+R/) || [])[1];
    if (pages) walk(pages, 0);
    Object.keys(objs).forEach((k) => {
      if (objs[k].raw != null && order.indexOf(k) < 0) order.push(k);
    });
    const out = [];
    for (const k of order) {
      const o = objs[k];
      if (!o || o.raw == null || /\/Subtype\s*\/Image|\/Type\s*\/(ObjStm|XRef|Metadata)/.test(o.dict)) continue;
      const t = await decode(o);
      if (!t || /begincmap/.test(t) || !/\bBT\b/.test(t)) continue;
      const txt = contentText(t, cmaps);
      if (txt.trim()) out.push(txt);
    }
    return out
      .join('\n')
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }
  function parseCMap(t) {
    const map = new Map();
    const cs = (t || '').match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
    const width = cs ? Math.max(1, cs[1].length / 2) : 1;
    const uni = (h) => {
      let r = '';
      if (h.length <= 2) return h ? String.fromCharCode(parseInt(h, 16)) : '';
      for (let i = 0; i + 4 <= h.length; i += 4) r += String.fromCharCode(parseInt(h.substr(i, 4), 16));
      return r;
    };
    (t || '').replace(/beginbfchar([\s\S]*?)endbfchar/g, (x, body) =>
      body.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g, (y, a, b) => {
        map.set(parseInt(a, 16), uni(b));
        return y;
      }),
    );
    (t || '').replace(/beginbfrange([\s\S]*?)endbfrange/g, (x, body) =>
      body.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]*)>|\[([^\]]*)\])/g, (y, a, b, dst, arr) => {
        const lo = parseInt(a, 16),
          hi = parseInt(b, 16);
        if (hi < lo || hi - lo > 65535) return y;
        if (arr != null)
          (arr.match(/<[0-9a-fA-F]*>/g) || []).forEach((it, i) => map.set(lo + i, uni(it.slice(1, -1))));
        else {
          const base = uni(dst);
          if (base)
            for (let c = lo; c <= hi; c++)
              map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo));
        }
        return y;
      }),
    );
    return { map, width };
  }
  // Text shown by one content stream: strings of Tj, TJ, ' and ", with line breaks where the text moves down.
  function contentText(c, cmaps) {
    const WIN = { 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0xa0: ' ' };
    let font = null,
      size = 12,
      scale = 1,
      seg = 0,
      out = '',
      lastY = null,
      stack = [];
    const dec = (bytes) => {
      const cm = font && cmaps[font];
      let r = '';
      if (cm && cm.map.size) {
        for (let i = 0; i + cm.width <= bytes.length; i += cm.width) {
          let code = 0;
          for (let j = 0; j < cm.width; j++) code = code * 256 + bytes.charCodeAt(i + j);
          r += cm.map.has(code) ? cm.map.get(code) : cm.width === 1 ? String.fromCharCode(code) : '';
        }
        return r;
      }
      for (let i = 0; i < bytes.length; i++) {
        const ch = bytes.charCodeAt(i);
        r += WIN[ch] || (ch >= 32 && (ch < 127 || ch > 160) ? String.fromCharCode(ch) : ch === 9 ? ' ' : '');
      }
      return r;
    };
    const nl = () => {
      if (out && !out.endsWith('\n')) out += '\n';
    };
    let i = 0;
    const n = c.length;
    while (i < n) {
      const ch = c[i];
      if (/\s/.test(ch)) {
        i++;
      } else if (ch === '%') {
        while (i < n && c[i] !== '\n' && c[i] !== '\r') i++;
      } else if (ch === '(') {
        let depth = 1,
          str = '';
        i++;
        while (i < n && depth) {
          const x = c[i];
          if (x === '\\') {
            const y = c[i + 1];
            const esc1 = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
            if (y in esc1) {
              str += esc1[y];
              i += 2;
            } else if (/[0-7]/.test(y)) {
              let oct = '';
              i++;
              while (oct.length < 3 && /[0-7]/.test(c[i])) oct += c[i++];
              str += String.fromCharCode(parseInt(oct, 8) & 255);
            } else if (y === '\r' || y === '\n') {
              i += y === '\r' && c[i + 2] === '\n' ? 3 : 2;
            } else {
              str += y || '';
              i += 2;
            }
            continue;
          }
          if (x === '(') depth++;
          else if (x === ')' && !--depth) {
            i++;
            break;
          }
          str += x;
          i++;
        }
        stack.push({ s: str });
      } else if (ch === '<' && c[i + 1] === '<') {
        i += 2;
      } else if (ch === '>' && c[i + 1] === '>') {
        i += 2;
      } else if (ch === '<') {
        const end = c.indexOf('>', i);
        let h = c.slice(i + 1, end < 0 ? n : end).replace(/[^0-9a-fA-F]/g, '');
        if (h.length % 2) h += '0';
        let str = '';
        for (let k = 0; k < h.length; k += 2) str += String.fromCharCode(parseInt(h.substr(k, 2), 16));
        stack.push({ s: str });
        i = end < 0 ? n : end + 1;
      } else if (ch === '[') {
        stack.push('[');
        i++;
      } else if (ch === ']') {
        const k = stack.lastIndexOf('[');
        const arr = k < 0 ? [] : stack.splice(k);
        arr.shift();
        stack.push({ a: arr });
        i++;
      } else if (ch === '/') {
        let j = i + 1;
        while (j < n && !/[\s/\[\]()<>{}%]/.test(c[j])) j++;
        stack.push({ name: c.slice(i + 1, j) });
        i = j;
      } else if (/[0-9+\-.]/.test(ch)) {
        let j = i + 1;
        while (j < n && /[0-9.]/.test(c[j])) j++;
        stack.push(+c.slice(i, j) || 0);
        i = j;
      } else {
        let j = i;
        while (j < n && !/[\s/\[\]()<>{}%]/.test(c[j])) j++;
        if (j === i) j = i + 1;
        const op = c.slice(i, j);
        i = j;
        if (op === 'Tf') {
          const f = stack[stack.length - 2];
          font = f && f.name;
          if (typeof stack[stack.length - 1] === 'number') size = Math.abs(stack[stack.length - 1]) || size;
        } else if (op === 'Tj' || op === "'" || op === '"') {
          if (op !== 'Tj') nl();
          const t = stack[stack.length - 1];
          if (t && t.s != null) out += dec(t.s);
        } else if (op === 'TJ') {
          const t = stack[stack.length - 1];
          ((t && t.a) || []).forEach((x) => {
            if (x && x.s != null) out += dec(x.s);
            else if (typeof x === 'number' && x < -180 && !out.endsWith(' ')) out += ' ';
          });
        } else if (op === 'Td' || op === 'TD') {
          const ty = stack[stack.length - 1],
            tx = stack[stack.length - 2];
          if (typeof ty === 'number' && Math.abs(ty) > 0.01) nl();
          else if (!/\s$/.test(out) && typeof tx === 'number') {
            // Same line: a space only when the move is clearly wider than the text written since the last move
            // (about half the font size per character), i.e. there is a gap between words.
            const chars = out.length - seg;
            if (tx * Math.abs(scale) > chars * size * 0.5 * 1.15 + size * 0.2) out += ' ';
          }
          seg = out.length;
        } else if (op === 'Tm') {
          // A new text position: a new line only when the text moves up or down.
          const y = stack[stack.length - 1];
          if (typeof stack[stack.length - 6] === 'number') scale = stack[stack.length - 6] || 1;
          if (typeof y !== 'number' || lastY == null || Math.abs(y - lastY) > 0.5) nl();
          else if (!out.endsWith(' ') && !out.endsWith('\n')) out += ' ';
          if (typeof y === 'number') lastY = y;
          seg = out.length;
        } else if (op === 'T*' || op === 'ET') {
          nl();
          seg = out.length;
        } else if (op === 'ID') {
          const e = c.indexOf('EI', i);
          i = e < 0 ? n : e + 2;
        }
        stack = [];
      }
    }
    return out;
  }
  // Reads one file. Returns { content, status: 'indexed' | 'empty' | 'failed', error, truncated }.
  // Throws (with a message for the user) when a text file can't be used at all.
  async function readDoc(f) {
    const ext = extOf(f.name);
    if (!DOC_EXT.includes(ext)) {
      const text = await f.text();
      if (ext === 'json') {
        try {
          JSON.parse(text);
        } catch (e) {
          throw fileErr('isn’t valid JSON');
        }
      }
      return { content: text, status: 'indexed' };
    }
    const bytes = new Uint8Array(await f.arrayBuffer());
    const bad = { pdf: 'it isn’t a valid PDF', docx: 'it isn’t a valid Word document', xlsx: 'it isn’t a valid Excel workbook' }[ext];
    let text;
    try {
      text = ext === 'pdf' ? await pdfText(bytes) : ext === 'docx' ? await docxText(bytes) : await xlsxText(bytes);
    } catch (e) {
      const why = e && e.userMessage && /^it/.test(e.userMessage) ? e.userMessage : bad;
      return { content: '', status: 'failed', error: why };
    }
    text = String(text || '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    let truncated = false;
    if (text.length > MAX_FILE) {
      text = text.slice(0, MAX_FILE);
      truncated = true;
    }
    return { content: text, status: text ? 'indexed' : 'empty', truncated };
  }
  function validateFile(f, names) {
    const ext = extOf(f.name);
    // Size first, so an oversized file is told about the limit whatever its type.
    const max = DOC_EXT.includes(ext) || !ALLOWED_EXT.includes(ext) ? MAX_DOC_FILE : MAX_FILE;
    if (f.size > max)
      return (
        '“' + f.name + '” is larger than the ' + fmtLimit(max) + ' size limit' + (ALLOWED_EXT.includes(ext) ? ' for .' + ext + ' files.' : '.')
      );
    if (!ALLOWED_EXT.includes(ext)) return '“' + f.name + '” isn’t supported. Upload ' + EXT_LIST + ' files.';
    if (f.size === 0) return '“' + f.name + '” is empty.';
    if (names.has(f.name.toLowerCase())) return '“' + f.name + '” already exists in this knowledge base.';
    return null;
  }
  // Reads `files` and hands each usable one to onAdd({ name, size, content, status, error }).
  // `job` (optional) shows progress and can be cancelled.
  async function readFiles(files, names, limit, onAdd, job) {
    let added = 0;
    for (const f of files) {
      if (job && job.cancelled) break;
      const err = validateFile(f, names);
      if (err) {
        toast(err, 'error');
        continue;
      }
      if (limit() <= 0) {
        toast('An agent can have up to ' + MAX_DOCS + ' documents.', 'error');
        break;
      }
      if (job) {
        job.current = f.name;
        uploadProgress();
      }
      let r;
      try {
        r = await readDoc(f);
      } catch (e) {
        if (!(job && job.cancelled))
          toast(e && e.userMessage ? '“' + f.name + '” ' + e.userMessage + '.' : 'Couldn’t read “' + f.name + '”.', 'error');
        continue;
      } finally {
        if (job) {
          job.done++;
          uploadProgress();
        }
      }
      if (job && job.cancelled) break;
      if (r.status === 'failed')
        toast('Couldn’t index “' + f.name + '”: ' + r.error + '. It’s listed with the status Failed.', 'error');
      else if (r.status === 'empty')
        toast('No text could be extracted from “' + f.name + '” (it may be a scanned image). It has 0 passages.', 'error');
      else if (r.truncated) toast('“' + f.name + '” has a lot of text: only the first 1 MB was kept.', 'error');
      onAdd({ name: f.name, size: f.size, content: r.content, status: r.status, error: r.error || '' });
      names.add(f.name.toLowerCase());
      added++;
    }
    return added;
  }
  const docStatusOf = (d) => (d.status === 'failed' ? 'failed' : d.status === 'empty' ? 'empty' : 'indexed');
  // A new document record from what readFiles produced.
  function newDoc(agentId, f) {
    const d = { id: uid('d'), agentId, name: f.name, type: extOf(f.name), size: f.size, content: f.content || '', uploadedAt: now() };
    if (f.status && f.status !== 'indexed') d.status = f.status;
    if (f.error) d.error = f.error;
    return d;
  }
  // Updates the progress line of the upload in progress without redrawing the page.
  function uploadProgress() {
    const job = ui.upload;
    const el = document.querySelector('[data-testid="upload-progress-text"]');
    if (!job || !el) return;
    el.textContent = uploadProgressText(job);
    const bar = document.querySelector('[data-testid="upload-progress-bar"]');
    if (bar) bar.style.width = Math.round((job.done / Math.max(1, job.total)) * 100) + '%';
  }
  function uploadProgressText(job) {
    return (
      'Reading and indexing ' +
      (job.current ? '“' + job.current + '”' : plural(job.total, 'file')) +
      (job.total > 1 ? ' (' + Math.min(job.done + 1, job.total) + ' of ' + job.total + ')' : '') +
      '…'
    );
  }
  function uploadProgressHtml() {
    const job = ui.upload;
    if (!job) return '';
    return (
      '<div class="upload-progress" role="status" data-testid="upload-progress"><div class="up-row"><span data-testid="upload-progress-text">' +
      esc(uploadProgressText(job)) +
      '</span><button type="button" class="btn sm" data-action="cancel-upload" data-testid="btn-cancel-upload">Cancel upload</button></div><div class="up-bar"><i data-testid="upload-progress-bar" style="width:' +
      Math.round((job.done / Math.max(1, job.total)) * 100) +
      '%"></i></div></div>'
    );
  }
  function cancelUpload() {
    const job = ui.upload;
    if (!job) return;
    job.cancelled = true;
    ui.upload = null;
    if (job.wake) job.wake();
    render();
  }
  async function uploadFiles(files, agentId) {
    if (!canUpload()) {
      toast('Your admin has turned off document uploads.', 'error');
      return;
    }
    const a = getAgent(agentId);
    if (!a) {
      toast('Choose an agent to upload to.', 'error');
      return;
    }
    if (!canViewAgent(a)) {
      toast('Only the agent’s owner or an admin can add documents to it.', 'error');
      return;
    }
    // Report wrong types, sizes and duplicates straight away; only usable files start an upload.
    const known = new Set(agentDocs(agentId).map((d) => d.name.toLowerCase()));
    const usable = [];
    for (const f of files) {
      const err = validateFile(f, known);
      if (err) toast(err, 'error');
      else {
        usable.push(f);
        known.add(f.name.toLowerCase());
      }
    }
    if (!usable.length) return;
    // One upload at a time: a new one waits for the one in progress.
    const run = uploadQueue.then(() => runUpload(usable, agentId));
    uploadQueue = run.catch(() => {});
    return run;
  }
  let uploadQueue = Promise.resolve();
  async function runUpload(files, agentId) {
    const a = getAgent(agentId);
    if (!a) return;
    const job = { agentId, total: files.length, done: 0, current: '', cancelled: false, started: now(), wake: null };
    ui.upload = job;
    render();
    const pending = [];
    const names = new Set(agentDocs(agentId).map((d) => d.name.toLowerCase()));
    try {
      await readFiles(files, names, () => MAX_DOCS - agentDocs(agentId).length - pending.length, (f) => pending.push(f), job);
      // Keep the progress and its Cancel button on screen for a moment, so even a quick upload can be stopped.
      const wait = 900 - (now() - job.started);
      if (wait > 0 && !job.cancelled)
        await new Promise((res) => {
          job.wake = res;
          setTimeout(res, wait);
        });
    } finally {
      if (ui.upload === job) ui.upload = null;
    }
    if (job.cancelled) {
      render();
      toast('Upload cancelled. No documents were added.');
      return;
    }
    if (!getAgent(agentId)) {
      render();
      return;
    }
    pending.forEach((f) => state.docs.push(newDoc(agentId, f)));
    if (pending.length)
      audit('doc_uploaded', pending.map((f) => '“' + f.name + '”').join(', ') + ' uploaded to agent “' + a.name + '”');
    if (pending.length) save();
    render();
    const ok = pending.filter((f) => f.status !== 'failed').length;
    if (ok) toast('Uploaded ' + plural(ok, 'document') + ' to ' + a.name);
  }
  async function queueFiles(files) {
    const b = ui.builder;
    if (!b) return;
    const names = new Set(b.files.map((f) => f.name.toLowerCase()));
    const n = await readFiles(
      files,
      names,
      () => MAX_DOCS - b.files.length,
      (f) => b.files.push(f),
    );
    if (n) {
      render();
      toast('Added ' + plural(n, 'file') + ' to upload');
    }
  }
  function runSchedule(s) {
    const a = getAgent(s.agentId);
    if (!a) return;
    const chat = {
      id: uid('c'),
      agentId: a.id,
      title: autoTitle(s.question),
      scheduled: true,
      ownerId: session.userId,
      temp: false,
      pinned: false,
      messages: [],
      createdAt: now(),
      updatedAt: now(),
    };
    chat.messages.push({ id: uid('m'), role: 'user', text: s.question, ts: now() });
    const ans = localAnswer(chat, s.question);
    chat.messages.push({
      id: uid('m'),
      role: 'assistant',
      text: ans.text,
      status: 'done',
      model: 'local',
      kind: ans.kind,
      excerpts: ans.excerpts || [],
      grounding: ans.grounding || null,
      followups: ans.followups || [],
      ts: now(),
      feedback: null,
    });
    state.chats.push(chat);
    s.lastRun = now();
    state.usage.questions++;
    save();
    render();
    toast('Ran “' + clip(s.question, 40) + '”', 'ok', { label: 'Open chat', fn: () => go('chat-' + chat.id) });
  }
  function readSchedForm(f) {
    return {
      agentId: f.elements.agentId.value,
      question: f.elements.question.value.trim(),
      frequency: f.elements.frequency.value,
      time: f.elements.time.value,
      day: f.elements.day ? +f.elements.day.value : ui.modal.values.day != null ? ui.modal.values.day : 1,
      dom: f.elements.dom ? f.elements.dom.value : ui.modal.values.dom || 1,
      enabled: f.elements.enabled.checked,
    };
  }
  function toggleTheme() {
    state.settings.theme = resolvedDark() ? 'light' : 'dark';
    save();
    render();
  }
  function toggleSidebar() {
    if (innerWidth <= 820) ui.sideOpen = !ui.sideOpen;
    else {
      state.settings.sidebarCollapsed = !state.settings.sidebarCollapsed;
      save();
    }
    render();
  }
  function focusComposerSoon() {
    setTimeout(() => {
      const c = $('#composer-input');
      if (c) {
        c.focus();
        c.setSelectionRange(c.value.length, c.value.length);
      }
    }, 60);
  }
  function usePrompt(id) {
    const p = state.prompts.find((x) => x.id === id);
    if (!p) return;
    ui.draft.home = p.text;
    go('new');
    focusComposerSoon();
    toast('Prompt added to the message box');
  }
  function focusInvalid() {
    const f = $('.inp.invalid');
    if (f) f.focus();
  }
  function liveSummary(d) {
    return caps
      .sample(
        'Summarize this ERP project document for a consultant in 3 to 6 "- " bullets. Quote account numbers, codes, limits and approvers exactly. Plain text, no headings.\n\nDocument: ' +
          d.name +
          '\n\n' +
          clip(d.content, 12000),
        { modelTier: liveTier(), cache: true },
      )
      .then((r) => {
        state.usage.liveCalls++;
        return r.text;
      });
  }
  function onComposerInput(ta) {
    const key = ta.dataset.key;
    ui.draft[key] = ta.value;
    autosize(ta);
    const cc = $('[data-testid="char-count"]');
    if (cc) cc.textContent = ta.value.length + '/' + MAX_MSG;
    const sb = $('[data-testid="btn-send"]');
    if (sb) sb.disabled = !ta.value.trim() || !!ui.gen;
    updateSlash(ta);
  }
  function updateSlash(ta) {
    const v = ta.value;
    const pop = $('#slash-pop');
    if (!pop) return;
    let items = null,
      kind = null;
    const hashM = novaOn('palette') && DB ? v.slice(0, ta.selectionStart).match(/(^|\s)#([\w&.-]*)$/) : null;
    if (/^\/\S*$/.test(v)) {
      kind = 'cmd';
      const q = v.toLowerCase();
      items = COMMANDS.filter((c) => c.cmd.indexOf(q) === 0);
    } else if (hashM) {
      kind = 'company';
      const q = hashM[2].toLowerCase();
      try {
        items = companiesList()
          .filter((c) => c[1].toLowerCase().includes(q) || c[0].toLowerCase().startsWith(q))
          .slice(0, 8)
          .map((c) => ({ id: c[0], name: c[1], sub: c[2] + ' · ' + c[3] }));
      } catch (e) {
        items = [];
      }
    } else if (ta.dataset.key === 'home') {
      const m = v.slice(0, ta.selectionStart).match(/(^|\s)@(\w*)$/);
      if (m) {
        kind = 'agent';
        const q = m[2].toLowerCase();
        items = state.agents.filter((a) => a.name.toLowerCase().includes(q) || a.client.toLowerCase().includes(q));
      }
    }
    if (!items || !items.length) {
      ui.slash = null;
      pop.hidden = true;
      pop.innerHTML = '';
      return;
    }
    const idx = ui.slash && ui.slash.kind === kind ? Math.min(ui.slash.idx, items.length - 1) : 0;
    ui.slash = { kind, items, idx };
    pop.hidden = false;
    pop.innerHTML = items
      .map((it, i) =>
        kind === 'cmd'
          ? '<button type="button" class="slash-item" role="option" aria-selected="' +
            (i === idx) +
            '" data-action="slash-pick" data-value="' +
            i +
            '" data-testid="slash-item"><code>' +
            it.cmd +
            '</code><small>' +
            esc((it.args ? it.args + ' · ' : '') + it.desc) +
            '</small></button>'
          : kind === 'company'
            ? '<button type="button" class="slash-item" role="option" aria-selected="' +
              (i === idx) +
              '" data-action="slash-pick" data-value="' +
              i +
              '" data-testid="company-mention-item"><code>' +
              esc(it.id) +
              '</code><span>' +
              esc(it.name) +
              '</span><small>' +
              esc(it.sub) +
              '</small></button>'
            : '<button type="button" class="slash-item" role="option" aria-selected="' +
              (i === idx) +
              '" data-action="slash-pick" data-value="' +
              i +
              '" data-testid="mention-item">' +
              avatar(it, 'xs') +
              '<span>' +
              esc(it.name) +
              '</span></button>',
      )
      .join('');
  }
  function pickSlash(i) {
    const s = ui.slash;
    const ta = $('#composer-input');
    if (!s || !ta) return;
    const it = s.items[i];
    if (!it) return;
    if (s.kind === 'cmd') ta.value = it.cmd + (it.args ? ' ' : '');
    else if (s.kind === 'company') {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos).replace(/(^|\s)#([\w&.-]*)$/, '$1' + it.name + ' ');
      ta.value = before + ta.value.slice(pos);
      ta.setSelectionRange(before.length, before.length);
    } else {
      const pos = ta.selectionStart;
      ta.value = ta.value.slice(0, pos).replace(/(^|\s)@(\w*)$/, '$1') + ta.value.slice(pos);
      ui.mode = 'agent';
      ui.homeAgent = it.id;
    }
    ui.slash = null;
    ui.draft[ta.dataset.key] = ta.value;
    if (s.kind === 'agent') {
      render();
      focusComposerSoon();
      toast('Agent set to ' + it.name);
    } else {
      ta.focus();
      onComposerInput(ta);
    }
  }
  function updateKb() {
    const s = $('#kb-slot');
    if (s)
      s.innerHTML = docTable(globalDocs(), {
        showAgent: true,
        selectable: true,
        filtered: !!(ui.kb.q || ui.kb.agent !== 'all'),
      });
    const t = $('[data-testid="kb-total"]');
    if (t) t.textContent = plural(globalDocs().length, 'document');
    const n = [...ui.kb.sel].filter((id) => getDoc(id)).length;
    const c = $('[data-testid="selected-count"]');
    if (c) c.textContent = n;
    const b = $('[data-testid="btn-bulk-delete"]');
    if (b) b.disabled = !n;
  }

  /* =================== Click handler =================== */
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.matches && t.matches('[data-overlay]')) {
      if (ui.palette) closePalette();
      else closeModal();
      return;
    }
    const el = t.closest('[data-action]');
    if (ui.pop && !t.closest('.pop') && !(el && el.dataset.action === 'pop')) closePop();
    if (!el || el.matches('input')) return;
    if (el.getAttribute('aria-disabled') === 'true') return;
    const a = el.dataset.action,
      id = el.dataset.id,
      val = el.dataset.value;
    if (a !== 'pop' && el.closest('.pop')) closePop();
    const chatNow = route.name === 'chat' ? getChat(route.id) : null;
    switch (a) {
      case 'pop':
        e.preventDefault();
        openPop(val, el, id);
        break;
      case 'mic': {
        if (!caps.dictation) break;
        if (ui.listening) {
          caps.dictation.stop().catch(() => {});
          break;
        }
        caps.dictation.start().catch((err) => {
          const c = err && err.code;
          if (c === 'not_granted') toast('Microphone access wasn’t allowed. You can keep typing.', 'error');
          else if (c === 'unavailable') {
            caps.dictation = null;
            render();
            toast('Voice input isn’t available here.', 'error');
          } else if (c === 'rate_limited') toast('Voice input is busy. Try again in a moment.', 'error');
          else if (c && c !== 'stopped' && c !== 'dismissed') toast('Voice input couldn’t start.', 'error');
        });
        break;
      }
      case 'speak': {
        const f = findMsg(id);
        if (!f || !caps.tts) break;
        if (ui.speaking === id) {
          caps.tts.stop();
          ui.speaking = null;
          render();
          break;
        }
        const txt = clip(plain(f.msg.text) + (f.msg.excerpts || []).map((x) => ' ' + x.text).join(''), 1990);
        ui.speaking = id;
        render();
        caps.tts
          .speak(txt)
          .then(() => {
            if (ui.speaking === id) {
              ui.speaking = null;
              render();
            }
          })
          .catch((err) => {
            if (ui.speaking === id) ui.speaking = null;
            const c = err && err.code;
            if (c === 'not_granted') caps.tts = null;
            else if (c === 'no_gesture') toast('Click the speaker again to start reading.', 'error');
            else if (c && c !== 'stopped') toast('Couldn’t read this answer aloud.', 'error');
            render();
          });
        break;
      }
      case 'open-side':
        if (innerWidth <= 820) ui.sideOpen = true;
        else {
          state.settings.sidebarCollapsed = false;
          save();
        }
        render();
        break;
      case 'close-side':
        ui.sideOpen = false;
        render();
        break;
      case 'toggle-sidebar':
        toggleSidebar();
        break;
      case 'nav-back':
        history.back();
        break;
      case 'nav-forward':
        history.forward();
        break;
      case 'open-palette':
        openPalette();
        break;
      case 'toggle-section':
        state.settings.sections[val] = !state.settings.sections[val];
        save();
        render();
        break;
      case 'toggle-theme':
        toggleTheme();
        break;
      case 'toggle-temp':
        ui.temp = !ui.temp;
        render();
        toast(ui.temp ? 'Temporary chat on. It won’t be saved after you reload.' : 'Temporary chat off');
        break;
      case 'go':
        go(val);
        break;
      case 'set-mode':
        ui.mode = val;
        render();
        focusComposerSoon();
        break;
      case 'pick-agent':
        ui.homeAgent = val;
        ui.mode = 'agent';
        render();
        focusComposerSoon();
        break;
      case 'set-model':
        if (val === 'live' && !liveAllowed()) break;
        ui.model = val;
        render();
        toast(val === 'live' ? 'Switched to Nova Live' : 'Switched to Nova Local');
        break;
      case 'set-effort':
        ui.effort = val;
        render();
        break;
      case 'set-chat-filter':
        ui.chatFilter = val;
        render();
        break;
      case 'composer-upload': {
        const aid = chatNow ? chatNow.agentId : ui.mode === 'agent' ? ui.homeAgent : null;
        if (!aid) {
          toast('Switch to Agent mode and pick an agent to upload documents.', 'error');
          break;
        }
        ui.uploadTarget = aid;
        const f = $('#composer-file');
        if (f) f.click();
        break;
      }
      case 'insert-prompt':
        openModal({ type: 'prompt-picker', q: '' });
        break;
      case 'insert-slash': {
        const ta = $('#composer-input');
        if (ta) {
          ta.value = '/';
          ta.focus();
          onComposerInput(ta);
        }
        break;
      }
      case 'pick-prompt': {
        const p = state.prompts.find((x) => x.id === id);
        const ta = $('#composer-input');
        if (!p || !ta) break;
        const key = ta.dataset.key;
        ui.draft[key] = (ui.draft[key] ? ui.draft[key].replace(/\s+$/, '') + '\n' : '') + p.text;
        closeModal();
        render();
        focusComposerSoon();
        break;
      }
      case 'slash-pick':
        pickSlash(+val);
        break;
      case 'stop':
        stopGen();
        break;
      case 'send-text':
        if (chatNow) sendMessage(chatNow, val);
        else startChat(val);
        break;
      case 'jump': {
        const th = $('#thread');
        if (th) {
          th.scrollTop = th.scrollHeight;
          ui.stick = true;
          el.hidden = true;
        }
        break;
      }
      case 'copy-msg': {
        const f = findMsg(id);
        if (f)
          copyText(
            (f.msg.text || '') +
              ((f.msg.excerpts || []).length
                ? '\n\nSources:\n' + f.msg.excerpts.map((x) => '- ' + x.text + ' (' + x.doc + ')').join('\n')
                : ''),
          );
        break;
      }
      case 'regenerate':
      case 'retry': {
        const f = findMsg(id);
        if (f) regenerate(f.chat);
        break;
      }
      case 'feedback-up': {
        const f = findMsg(id);
        if (!f) break;
        f.msg.feedback = f.msg.feedback === 'up' ? null : 'up';
        f.msg.feedbackReason = null;
        save();
        render();
        if (f.msg.feedback) toast('Thanks for the feedback');
        break;
      }
      case 'feedback-down': {
        const f = findMsg(id);
        if (!f) break;
        if (f.msg.feedback === 'down') {
          f.msg.feedback = null;
          f.msg.feedbackReason = null;
          save();
          render();
          break;
        }
        openModal({ type: 'feedback', id, values: {} });
        break;
      }
      case 'edit-msg':
        if (ui.gen) break;
        ui.editing = id;
        render();
        {
          const x = $('#edit-input');
          if (x) {
            x.focus();
            x.setSelectionRange(x.value.length, x.value.length);
          }
        }
        break;
      case 'cancel-edit':
        ui.editing = null;
        render();
        break;
      case 'open-source':
        openModal({ type: 'doc', id, hl: +val });
        break;
      case 'pin-chat': {
        const c = getChat(id);
        if (!c) break;
        c.pinned = !c.pinned;
        save();
        render();
        toast(c.pinned ? 'Chat pinned' : 'Chat unpinned');
        break;
      }
      case 'rename-chat': {
        const c = getChat(id);
        if (c) openModal({ type: 'rename', id, values: { title: c.title } });
        break;
      }
      case 'export-chat': {
        const c = getChat(id);
        if (c)
          saveFile(
            autoTitle(c.title)
              .replace(/[^a-z0-9]+/gi, '-')
              .replace(/^-|-$/g, '')
              .toLowerCase()
              .slice(0, 50) + '.md',
            chatMarkdown(c),
            'Chat exported',
          );
        break;
      }
      case 'delete-chat':
        deleteChat(id);
        break;
      case 'pin-agent': {
        const ag = getAgent(id);
        if (!ag) break;
        const on = togglePin(ag);
        save();
        render();
        toast(on ? 'Agent pinned' : 'Agent unpinned');
        break;
      }
      case 'start-agent-chat':
        ui.mode = 'agent';
        ui.homeAgent = id;
        go('new');
        focusComposerSoon();
        break;
      case 'agent-starter':
        ui.mode = 'agent';
        ui.homeAgent = id;
        startChat(val);
        break;
      case 'duplicate-agent':
        duplicateAgent(id);
        break;
      case 'delete-agent':
        deleteAgent(id);
        break;
      case 'clear-agent-filters':
        ui.agentQ = '';
        ui.agentSource = 'all';
        render();
        break;
      case 'clear-agent-chats': {
        const ag = getAgent(id);
        if (!ag) break;
        if (!canViewAgent(ag)) {
          toast('Only the agent’s owner or an admin can change this agent.', 'error');
          break;
        }
        confirmBox(
          'Clear all chats?',
          'Every chat with “' + ag.name + '” will be deleted. Documents stay.',
          'Clear chats',
          true,
          () => {
            if (ui.gen) {
              const gc = getChat(ui.gen.chatId);
              if (gc && gc.agentId === id) stopGen();
            }
            state.chats = state.chats.filter((c) => c.agentId !== id);
            save();
            render();
            toast('Chats cleared');
          },
        );
        break;
      }
      case 'cancel-upload':
        cancelUpload();
        break;
      case 'discard-config':
        ui.cfg = null;
        render();
        toast('Changes discarded');
        break;
      case 'gen-instructions': {
        const form = el.closest('form');
        const isB = form.dataset.form === 'builder';
        let v;
        if (isB) {
          ui.builder.values = readAgentForm(form, ui.builder.values);
          v = ui.builder.values;
        } else {
          const ag = getAgent(form.dataset.id);
          ui.cfg = { id: ag.id, values: readAgentForm(form, ag), errors: (ui.cfg && ui.cfg.errors) || {} };
          v = ui.cfg.values;
        }
        const apply = (text) => {
          v.instructions = clip(String(text || '').trim(), 1000);
          (isB ? ui.builder : ui.cfg).errors.instructions = '';
          ui.genLoading = false;
          render();
          toast('Instructions drafted. Review and edit them.');
        };
        if (ui.model === 'live' && caps.sample) {
          ui.genLoading = true;
          render();
          caps
            .sample(
              'Write system instructions (max 900 characters) for an AI assistant that answers ERP migration questions for a consulting team.\nAgent name: ' +
                (v.name || '') +
                '\nClient: ' +
                (v.client || '') +
                '\nMigration: ' +
                (v.source || '') +
                ' to ' +
                (v.target || '') +
                '\nFocus: ' +
                (v.description || 'general finance migration') +
                '\nAnswer style: ' +
                (v.tone || 'concise') +
                '\nReturn only the instructions: one sentence saying who the assistant is, then short "- " bullet lines. No headings.',
              { modelTier: 'quick', cache: false },
            )
            .then((r) => {
              state.usage.liveCalls++;
              apply(r.text);
            })
            .catch((err) => {
              toast(liveErrorCopy(err && err.code) + ' Used the offline draft instead.', 'error');
              apply(genInstructionsLocal(v));
            });
        } else apply(genInstructionsLocal(v));
        break;
      }
      case 'cancel-builder': {
        const b = ui.builder;
        if (b && (b.values.name || b.values.client || b.files.length))
          confirmBox('Discard this agent?', 'Nothing has been saved yet.', 'Discard', true, () => {
            ui.builder = null;
            go('agents');
          });
        else {
          ui.builder = null;
          go('agents');
        }
        break;
      }
      case 'builder-back': {
        const form = el.closest('form');
        ui.builder.values = readAgentForm(form, ui.builder.values);
        ui.builder.errors = {};
        ui.builder.step--;
        render();
        break;
      }
      case 'unqueue': {
        const form = el.closest('form');
        if (form) ui.builder.values = readAgentForm(form, ui.builder.values);
        ui.builder.files.splice(+val, 1);
        render();
        break;
      }
      case 'view-doc':
        openModal({ type: 'doc', id });
        break;
      case 'ask-doc': {
        const d = getDoc(id);
        if (!d) break;
        ui.mode = 'agent';
        ui.homeAgent = d.agentId;
        ui.draft.home = 'About ' + d.name + ': ';
        closeModal();
        go('new');
        focusComposerSoon();
        break;
      }
      case 'delete-doc': {
        const d = getDoc(id);
        if (!d) break;
        confirmBox(
          'Delete document?',
          '“' +
            d.name +
            '” will be removed from ' +
            ((getAgent(d.agentId) || {}).name || 'this agent') +
            '. Existing answers keep their citations.',
          'Delete document',
          true,
          () => {
            state.docs = state.docs.filter((x) => x.id !== id);
            ui.kb.sel.delete(id);
            save();
            render();
            toast('Document deleted');
          },
        );
        break;
      }
      case 'bulk-delete': {
        const ids = [...ui.kb.sel].filter((x) => getDoc(x));
        if (!ids.length) break;
        confirmBox(
          'Delete ' + plural(ids.length, 'document') + '?',
          'The selected documents will be removed from their agents.',
          'Delete',
          true,
          () => {
            state.docs = state.docs.filter((d) => !ids.includes(d.id));
            ui.kb.sel.clear();
            save();
            render();
            toast('Deleted ' + plural(ids.length, 'document'));
          },
        );
        break;
      }
      case 'copy-doc': {
        const d = getDoc(id);
        if (d) copyText(d.content);
        break;
      }
      case 'summarize-doc': {
        const d = getDoc(id);
        const m = ui.modal;
        if (!d || !m) break;
        if (ui.model === 'live' && caps.sample) {
          m.loading = true;
          renderModal();
          liveSummary(d)
            .then((t) => {
              if (ui.modal === m) {
                m.loading = false;
                m.summary = t;
                renderModal();
              }
            })
            .catch((err) => {
              if (ui.modal === m) {
                m.loading = false;
                m.summary = localSummary(d);
                renderModal();
              }
              toast(liveErrorCopy(err && err.code) + ' Showing the offline summary.', 'error');
            });
        } else {
          m.summary = localSummary(d);
          renderModal();
        }
        break;
      }
      case 'copy-batch': {
        const r = ui.tools.batchResult || [];
        copyText(
          'Input,Best match,Target,Confidence\n' +
            r
              .map((x) =>
                [x.input, x.source || '', x.target || '', x.conf ? x.conf + '%' : '']
                  .map((c) => '"' + String(c).replace(/"/g, '""') + '"')
                  .join(','),
              )
              .join('\n'),
          'Copied as CSV',
        );
        break;
      }
      case 'reset-checklist':
        state.checklists[id] = [];
        save();
        render();
        break;
      case 'copy-summary':
        if (ui.tools.summary) copyText(ui.tools.summary.text);
        break;
      case 'new-prompt':
        openModal({ type: 'prompt', values: { category: 'Mapping' } });
        break;
      case 'edit-prompt': {
        const p = state.prompts.find((x) => x.id === id);
        if (p) openModal({ type: 'prompt', id, values: Object.assign({}, p) });
        break;
      }
      case 'delete-prompt': {
        const p = state.prompts.find((x) => x.id === id);
        if (p)
          confirmBox('Delete prompt?', '“' + p.title + '” will be deleted.', 'Delete prompt', true, () => {
            state.prompts = state.prompts.filter((x) => x.id !== id);
            save();
            render();
            toast('Prompt deleted');
          });
        break;
      }
      case 'use-prompt':
        usePrompt(id);
        break;
      case 'new-schedule':
        openModal({
          type: 'schedule',
          values: {
            agentId: (state.agents[0] || {}).id || '',
            frequency: 'weekly',
            day: 1,
            dom: 1,
            time: '09:00',
            enabled: true,
          },
        });
        break;
      case 'edit-schedule': {
        const s = state.schedules.find((x) => x.id === id);
        if (s) openModal({ type: 'schedule', id, values: Object.assign({}, s) });
        break;
      }
      case 'delete-schedule': {
        const s = state.schedules.find((x) => x.id === id);
        if (s)
          confirmBox(
            'Delete schedule?',
            '“' + clip(s.question, 60) + '” will stop running.',
            'Delete schedule',
            true,
            () => {
              state.schedules = state.schedules.filter((x) => x.id !== id);
              save();
              render();
              toast('Schedule deleted');
            },
          );
        break;
      }
      case 'run-schedule': {
        const s = state.schedules.find((x) => x.id === id);
        if (s) runSchedule(s);
        break;
      }
      case 'export-data':
        saveFile(
          'copilot-export-' + new Date().toISOString().slice(0, 10) + '.json',
          JSON.stringify(Object.assign({}, state, { chats: state.chats.filter((c) => !c.temp) }), null, 2),
          'Data exported',
        );
        break;
      case 'clear-all-chats':
        confirmBox(
          'Clear all chats?',
          'All of your chats will be deleted. Agents and documents stay.',
          'Clear all chats',
          true,
          () => {
            stopGen();
            state.chats = state.chats.filter((c) => c.ownerId !== session.userId);
            save();
            render();
            toast('Your chats were cleared');
          },
        );
        break;
      case 'reset-data':
        confirmBox(
          'Reset demo data?',
          'This restores the sample agents, documents, chats, prompts and schedules, and deletes everything you added. Your preferences stay.',
          'Reset data',
          true,
          () => {
            stopGen();
            const keep = state.settings;
            state = freshState();
            state.settings = keep;
            seedChats();
            ui.kb.sel.clear();
            resetUiRefs();
            ui.homeAgent = 'acme';
            ui.draft = {};
            save();
            go('new');
            toast('Demo data reset');
          },
        );
        break;
      case 'show-shortcuts':
        openModal({ type: 'shortcuts' });
        break;
      case 'logout':
        stopGen();
        session = null;
        saveSession();
        ui.login = {
          email: '',
          remember: true,
          errors: {},
          banner: '',
          loading: false,
          showPw: false,
          attempts: 0,
          lockUntil: 0,
          capsOn: false,
        };
        ui.modal = null;
        go('login');
        toast('Signed out');
        break;
      case 'forgot': {
        const em = $('#login-email');
        openModal({ type: 'forgot', values: { email: em ? em.value : '' } });
        break;
      }
      case 'toggle-password': {
        const em = $('#login-email'),
          pw = $('#login-password');
        ui.login.email = em ? em.value : '';
        const pv = pw ? pw.value : '';
        ui.login.showPw = !ui.login.showPw;
        render();
        const np = $('#login-password');
        if (np) np.value = pv;
        break;
      }
      case 'close-modal':
        closeModal();
        break;
      case 'confirm-modal': {
        const fn = ui.modal && ui.modal.onConfirm;
        closeModal();
        if (fn) fn();
        break;
      }
      case 'palette-pick': {
        const it = ui.palette && ui.palette.items[+val];
        closePalette();
        if (it) it.run();
        break;
      }
    }
  });

  /* =================== Change handler =================== */
  document.addEventListener('change', (e) => {
    const t = e.target,
      a = t.dataset.action;
    if (a === 'select-doc') {
      if (t.checked) ui.kb.sel.add(t.dataset.id);
      else ui.kb.sel.delete(t.dataset.id);
      updateKb();
      return;
    }
    if (a === 'select-all-docs') {
      globalDocs().forEach((d) => {
        if (t.checked) ui.kb.sel.add(d.id);
        else ui.kb.sel.delete(d.id);
      });
      updateKb();
      return;
    }
    if (a === 'check-item') {
      const id = t.dataset.id,
        i = +t.dataset.value;
      const arr = state.checklists[id] || [];
      state.checklists[id] = t.checked ? arr.concat(i) : arr.filter((x) => x !== i);
      save();
      render();
      return;
    }
    if (a === 'toggle-schedule') {
      const s = state.schedules.find((x) => x.id === t.dataset.id);
      if (s) {
        s.enabled = t.checked;
        save();
        render();
        toast(s.enabled ? 'Schedule resumed' : 'Schedule paused');
      }
      return;
    }
    if (a === 'toggle-setting') {
      state.settings[t.dataset.value] = t.checked;
      save();
      render();
      toast('Preferences saved');
      return;
    }
    if (a === 'set-setting') {
      state.settings[t.dataset.value] = t.value;
      save();
      render();
      toast('Preferences saved');
      return;
    }
    if (t.dataset.setting) {
      const k = t.dataset.setting;
      state.settings[k] = t.value;
      if (k === 'effort') ui.effort = t.value;
      if (k === 'defaultModel') ui.model = t.value === 'live' && caps.sample ? 'live' : 'local';
      save();
      render();
      toast('Preferences saved');
      return;
    }
    switch (t.id) {
      case 'agent-source':
        ui.agentSource = t.value;
        $('#agent-grid').innerHTML = agentGrid();
        break;
      case 'agent-sort':
        ui.agentSort = t.value;
        $('#agent-grid').innerHTML = agentGrid();
        break;
      case 'kb-agent-filter':
        ui.kb.agent = t.value;
        updateKb();
        break;
      case 'kb-upload-agent':
        ui.kb.uploadAgent = t.value;
        break;
      case 'tool-agent':
        Object.assign(ui.tools, {
          agent: t.value,
          mapResult: null,
          batchResult: null,
          health: null,
          healthDoc: '',
          checkDoc: '',
          sumDoc: '',
          summary: null,
          mapErr: '',
          batchErr: '',
          healthErr: '',
          sumErr: '',
        });
        render();
        break;
      case 'health-doc':
        ui.tools.healthDoc = t.value;
        ui.tools.health = null;
        ui.tools.healthErr = '';
        render();
        break;
      case 'check-doc':
        ui.tools.checkDoc = t.value;
        render();
        break;
      case 'sum-doc':
        ui.tools.sumDoc = t.value;
        ui.tools.summary = null;
        ui.tools.sumErr = '';
        render();
        break;
      case 'prompt-cat':
        ui.prompts.cat = t.value;
        render();
        break;
      case 'sc-freq':
        ui.modal.values = readSchedForm(t.form);
        renderModal();
        break;
      case 'composer-file':
        if (t.files.length) uploadFiles([...t.files], ui.uploadTarget);
        t.value = '';
        break;
      case 'builder-file': {
        const f = t.form || document.querySelector('[data-form="builder"]');
        if (f) ui.builder.values = readAgentForm(f, ui.builder.values);
        if (t.files.length) queueFiles([...t.files]);
        t.value = '';
        break;
      }
      case 'import-file':
        if (t.files[0]) importData(t.files[0]);
        t.value = '';
        break;
      default:
        if (t.classList.contains('kb-file')) {
          if (t.files.length) uploadFiles([...t.files], t.dataset.agent || ui.kb.uploadAgent);
          t.value = '';
        }
    }
  });
  async function importData(file) {
    if (extOf(file.name) !== 'json') {
      toast('Choose a .json export file.', 'error');
      return;
    }
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch (e) {
      toast('That file isn’t valid JSON.', 'error');
      return;
    }
    if (!obj || obj.v !== 2 || !Array.isArray(obj.agents) || !Array.isArray(obj.docs) || !Array.isArray(obj.chats)) {
      toast('That file isn’t a Copilot export.', 'error');
      return;
    }
    confirmBox(
      'Import data?',
      'This replaces your agents, documents, chats, prompts and schedules with the ' +
        plural(obj.agents.length, 'agent') +
        ' and ' +
        plural(obj.docs.length, 'document') +
        ' in “' +
        file.name +
        '”.',
      'Import',
      true,
      () => {
        stopGen();
        state = Object.assign(freshState(), obj);
        state.settings = Object.assign(defaultSettings(), obj.settings || {});
        state.settings.sections = Object.assign({ pinned: true, chats: true }, state.settings.sections || {});
        state.chats.forEach((c) =>
          c.messages.forEach((m) => {
            if (m.status && m.status !== 'done' && m.status !== 'error') m.status = 'stopped';
          }),
        );
        resetUiRefs();
        save();
        go('new');
        toast('Data imported');
      },
    );
  }

  /* =================== Input handler =================== */
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'composer-input') {
      onComposerInput(t);
      return;
    }
    if (t.dataset.counter) {
      const c = document.getElementById(t.dataset.counter);
      if (c) c.textContent = t.value.length + '/' + t.dataset.max;
    }
    if (t.dataset.out) {
      const o = document.getElementById(t.dataset.out);
      if (o) o.textContent = t.value;
    }
    switch (t.id) {
      case 'agent-search':
        ui.agentQ = t.value;
        $('#agent-grid').innerHTML = agentGrid();
        break;
      case 'kb-search':
        ui.kb.q = t.value;
        updateKb();
        break;
      case 'agent-kb-filter': {
        ui.agentKbQ = t.value;
        const s = $('#doc-slot');
        if (s && route.name === 'agent') {
          const q = t.value.trim().toLowerCase();
          s.innerHTML = docTable(
            agentDocs(route.id)
              .filter((d) => !q || d.name.toLowerCase().includes(q))
              .sort((a, b) => b.uploadedAt - a.uploadedAt),
            { filtered: !!q },
          );
        }
        break;
      }
      case 'prompt-search':
        ui.prompts.q = t.value;
        render();
        break;
      case 'palette-input':
        ui.palette.q = t.value;
        ui.palette.idx = 0;
        updatePalette();
        break;
      case 'picker-search': {
        ui.modal.q = t.value;
        renderModal();
        const p = $('#picker-search');
        if (p) {
          p.focus();
          p.setSelectionRange(p.value.length, p.value.length);
        }
        break;
      }
      case 'login-email':
        ui.login.email = t.value;
        break;
      case 'map-q':
        ui.tools.mapQ = t.value;
        break;
      case 'map-batch':
        ui.tools.batch = t.value;
        break;
    }
  });

  /* =================== Submit handler =================== */
  document.addEventListener('submit', (e) => {
    const f = e.target,
      kind = f.dataset.form;
    if (!kind) return;
    e.preventDefault();
    const T = ui.tools;
    if (kind === 'login') {
      const L = ui.login;
      if (L.loading || L.lockUntil > now()) return;
      const email = f.elements.email.value.trim(),
        pw = f.elements.password.value;
      const errs = {};
      if (!email) errs.email = 'Email is required';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errs.email = 'Enter a valid email address';
      if (!pw) errs.password = 'Password is required';
      L.email = email;
      L.remember = f.elements.remember.checked;
      L.errors = errs;
      L.banner = '';
      if (Object.keys(errs).length) {
        render();
        if (!errs.email && errs.password) {
        }
        const p = $('#login-password');
        if (p && !errs.email) p.value = pw;
        focusInvalid();
        return;
      }
      L.loading = true;
      render();
      const p2 = $('#login-password');
      if (p2) p2.value = pw;
      setTimeout(() => {
        L.loading = false;
        if (email.toLowerCase() === DEMO.email && pw === DEMO.password) {
          session = { email: DEMO.email, remember: L.remember, at: now() };
          saveSession();
          L.attempts = 0;
          L.errors = {};
          go('new');
          toast('Signed in');
        } else {
          L.attempts++;
          if (L.attempts >= 5) {
            L.lockUntil = now() + 30000;
            L.banner = '';
          } else
            L.banner =
              'Invalid email or password.' +
              (L.attempts >= 3 ? ' ' + plural(5 - L.attempts, 'attempt') + ' left before a 30-second lockout.' : '');
          render();
          const pp = $('#login-password');
          if (pp) pp.focus();
        }
      }, 700);
      return;
    }
    if (kind === 'composer') {
      const ta = f.querySelector('textarea');
      if (ui.slash && !(ui.slash.kind === 'cmd' && ui.slash.items.some((c) => c.cmd === ta.value.trim()))) {
        pickSlash(ui.slash.idx);
        return;
      }
      ui.slash = null;
      const key = f.dataset.key;
      if (key === 'home') startChat(ta.value);
      else {
        const c = getChat(key);
        if (c) sendMessage(c, ta.value);
      }
      return;
    }
    if (kind === 'edit-msg') {
      const v = f.elements.text.value.trim();
      const fm = findMsg(f.dataset.id);
      if (!fm) return;
      if (!v) {
        const er = f.querySelector('.err');
        er.textContent = 'Message can’t be empty';
        return;
      }
      const idx = fm.chat.messages.indexOf(fm.msg);
      fm.msg.text = v;
      fm.chat.messages = fm.chat.messages.slice(0, idx + 1);
      ui.editing = null;
      ui.stick = true;
      respond(fm.chat, v);
      return;
    }
    if (kind === 'builder') {
      const b = ui.builder;
      b.values = readAgentForm(f, b.values);
      const errs = validateAgent(b.values, null, b.step);
      b.errors = errs;
      if (Object.keys(errs).length) {
        render();
        focusInvalid();
        return;
      }
      if (b.step < 3) {
        b.step++;
        render();
        const pg = $('.page');
        if (pg) pg.scrollTop = 0;
        return;
      }
      const v = b.values;
      const all = validateAgent(v, null);
      if (Object.keys(all).length) {
        b.errors = all;
        b.step = all.name || all.client || all.source ? 0 : all.instructions || all.description ? 1 : 2;
        render();
        focusInvalid();
        return;
      }
      const ag = {
        id: uid('a'),
        name: v.name,
        client: v.client,
        source: v.source,
        target: v.target || 'NetSuite',
        color: v.color || 'cyan',
        description: v.description || '',
        instructions: v.instructions,
        tone: v.tone || 'concise',
        creativity: v.creativity != null ? v.creativity : 20,
        kbOnly: v.kbOnly !== false,
        citations: v.citations !== false,
        followups: v.followups !== false,
        starters: (v.starters || []).filter(Boolean),
        pinned: false,
        ownerId: session.userId,
        createdAt: now(),
      };
      state.agents.push(ag);
      b.files.forEach((x) => state.docs.push(newDoc(ag.id, x)));
      audit(
        'agent_created',
        'Agent “' + ag.name + '” for ' + ag.client + (b.files.length ? ' with ' + plural(b.files.length, 'document') : ''),
      );
      ui.builder = null;
      save();
      go('agent-' + ag.id);
      toast('Agent created');
      return;
    }
    if (kind === 'agent-config') {
      const ag = getAgent(f.dataset.id);
      if (!ag) return;
      if (!canViewAgent(ag)) {
        toast('Only the agent’s owner or an admin can change this agent.', 'error');
        return;
      }
      const v = readAgentForm(f, ag);
      const errs = validateAgent(v, ag.id);
      if (Object.keys(errs).length) {
        ui.cfg = { id: ag.id, values: v, errors: errs };
        render();
        focusInvalid();
        return;
      }
      v.starters = (v.starters || []).filter(Boolean);
      const oldName = ag.name;
      const changed = Object.keys(v).filter((k) => JSON.stringify(v[k]) !== JSON.stringify(ag[k]));
      Object.assign(ag, v);
      if (changed.length)
        audit(
          'agent_updated',
          'Agent “' +
            ag.name +
            '” updated' +
            (ag.name !== oldName ? ' (renamed from “' + oldName + '”)' : '') +
            ': ' +
            changed.join(', '),
        );
      ui.cfg = null;
      save();
      render();
      toast('Changes saved');
      return;
    }
    if (kind === 'paste') {
      if (!canUpload()) {
        toast('Your admin has turned off document uploads.', 'error');
        return;
      }
      const agentId = f.dataset.agent || ui.kb.uploadAgent;
      const ag = getAgent(agentId);
      const title = f.elements.title.value.trim(),
        content = f.elements.content.value.trim();
      const errs = {};
      if (!ag) {
        toast('Choose an agent to add the document to.', 'error');
        return;
      }
      if (!canViewAgent(ag)) {
        toast('Only the agent’s owner or an admin can change this agent.', 'error');
        return;
      }
      if (!title) errs.title = 'Document title is required';
      else if (title.length < 3) errs.title = 'Title must be at least 3 characters';
      if (!content) errs.content = 'Content is required';
      else if (content.length < 20) errs.content = 'Content must be at least 20 characters';
      const name = /\.(txt|csv|md|json)$/i.test(title) ? title : title + '.txt';
      if (!errs.title && agentDocs(agentId).some((d) => d.name.toLowerCase() === name.toLowerCase()))
        errs.title = 'A document with this name already exists';
      if (!errs.content && extOf(name) === 'json') {
        try {
          JSON.parse(content);
        } catch (x) {
          errs.content = 'Content isn’t valid JSON';
        }
      }
      ui.pasteErr = errs;
      ui.pasteVal = { title, content };
      if (Object.keys(errs).length) {
        render();
        focusInvalid();
        return;
      }
      if (agentDocs(agentId).length >= MAX_DOCS) {
        toast('An agent can have up to ' + MAX_DOCS + ' documents.', 'error');
        return;
      }
      state.docs.push({
        id: uid('d'),
        agentId,
        name,
        type: extOf(name),
        size: new Blob([content]).size,
        content,
        uploadedAt: now(),
      });
      audit('doc_added', 'Text document “' + name + '” added to agent “' + ag.name + '”');
      ui.pasteErr = null;
      ui.pasteVal = null;
      save();
      render();
      toast('Document added to ' + ag.name);
      return;
    }
    if (kind === 'mapper') {
      const q = f.elements.q.value.trim();
      T.mapQ = q;
      T.mapErr = '';
      if (!q) {
        T.mapErr = 'Enter an account name';
        T.mapResult = null;
        render();
        focusInvalid();
        return;
      }
      if (q.length < 2) {
        T.mapErr = 'Enter at least 2 characters';
        render();
        return;
      }
      T.mapResult = mapAccount(agentDocs(T.agent), getAgent(T.agent), q);
      render();
      return;
    }
    if (kind === 'mapper-batch') {
      const lines = f.elements.batch.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      T.batch = f.elements.batch.value;
      T.batchErr = '';
      if (!lines.length) {
        T.batchErr = 'Paste at least one account name';
        T.batchResult = null;
        render();
        return;
      }
      if (lines.length > 50) {
        T.batchErr = 'You can map up to 50 accounts at a time';
        render();
        return;
      }
      T.batchResult = lines.map((l) => {
        const r = mapAccount(agentDocs(T.agent), getAgent(T.agent), l)[0];
        return { input: l, source: r ? r.source : '', target: r ? r.target : '', conf: r ? r.conf : 0 };
      });
      render();
      toast('Mapped ' + plural(lines.length, 'account'));
      return;
    }
    if (kind === 'health') {
      const d = getDoc(f.elements['health-doc'] ? f.elements['health-doc'].value : T.healthDoc);
      T.healthErr = '';
      if (!d) {
        T.healthErr = 'Select a CSV document';
        render();
        return;
      }
      T.healthDoc = d.id;
      T.health = Object.assign(healthCheck(d), { name: d.name });
      render();
      return;
    }
    if (kind === 'summarize') {
      const d = getDoc(T.sumDoc);
      T.sumErr = '';
      if (!d) {
        T.sumErr = 'Select a document';
        render();
        return;
      }
      if (ui.model === 'live' && caps.sample) {
        T.sumLoading = true;
        render();
        liveSummary(d)
          .then((t) => {
            T.sumLoading = false;
            T.summary = { text: t, live: true };
            render();
          })
          .catch((err) => {
            T.sumLoading = false;
            T.summary = { text: localSummary(d), live: false };
            render();
            toast(liveErrorCopy(err && err.code) + ' Showing the offline summary.', 'error');
          });
      } else {
        T.summary = { text: localSummary(d), live: false };
        render();
      }
      return;
    }
    if (kind === 'prompt') {
      const id = f.dataset.id;
      const v = {
        title: f.elements.title.value.trim(),
        category: f.elements.category.value,
        text: f.elements.text.value.trim(),
      };
      const errs = {};
      if (!v.title) errs.title = 'Title is required';
      else if (v.title.length < 3) errs.title = 'Title must be at least 3 characters';
      else if (v.title.length > 60) errs.title = 'Title must be 60 characters or fewer';
      else if (state.prompts.some((p) => p.id !== id && p.title.toLowerCase() === v.title.toLowerCase()))
        errs.title = 'A prompt with this title already exists';
      if (!v.text) errs.text = 'Prompt text is required';
      else if (v.text.length < 10) errs.text = 'Prompt must be at least 10 characters';
      if (Object.keys(errs).length) {
        ui.modal.values = v;
        ui.modal.errors = errs;
        renderModal();
        return;
      }
      if (id)
        Object.assign(
          state.prompts.find((p) => p.id === id),
          v,
        );
      else state.prompts.push(Object.assign({ id: uid('p'), createdAt: now() }, v));
      save();
      closeModal();
      render();
      toast(id ? 'Prompt updated' : 'Prompt saved');
      return;
    }
    if (kind === 'schedule') {
      const id = f.dataset.id;
      const v = readSchedForm(f);
      const errs = {};
      if (!v.agentId) errs.agentId = 'Select an agent';
      if (!v.question) errs.question = 'Question is required';
      else if (v.question.length < 10) errs.question = 'Question must be at least 10 characters';
      if (!/^\d{2}:\d{2}$/.test(v.time || '')) errs.time = 'Choose a time';
      if (v.frequency === 'monthly') {
        const n = +v.dom;
        if (!Number.isInteger(n) || n < 1 || n > 28) errs.dom = 'Enter a day from 1 to 28';
        else v.dom = n;
      }
      if (
        !errs.question &&
        state.schedules.some(
          (s) =>
            s.id !== id &&
            s.agentId === v.agentId &&
            s.frequency === v.frequency &&
            s.question.toLowerCase() === v.question.toLowerCase(),
        )
      )
        errs.question = 'This schedule already exists';
      if (Object.keys(errs).length) {
        ui.modal.values = v;
        ui.modal.errors = errs;
        renderModal();
        return;
      }
      if (id)
        Object.assign(
          state.schedules.find((s) => s.id === id),
          v,
        );
      else state.schedules.push(Object.assign({ id: uid('s'), lastRun: null, createdAt: now() }, v));
      save();
      closeModal();
      render();
      toast(id ? 'Schedule updated' : 'Schedule created');
      return;
    }
    if (kind === 'feedback') {
      const r = f.querySelector('input[name=reason]:checked');
      const v = { reason: r ? r.value : '', comment: f.elements.comment.value.trim() };
      const errs = {};
      if (!v.reason) errs.reason = 'Choose a reason';
      if (v.reason === 'Other' && v.comment.length < 5) errs.comment = 'Add a comment of at least 5 characters';
      if (Object.keys(errs).length) {
        ui.modal.values = v;
        ui.modal.errors = errs;
        renderModal();
        return;
      }
      const fm = findMsg(f.dataset.id);
      if (fm) {
        fm.msg.feedback = 'down';
        fm.msg.feedbackReason = v.reason + (v.comment ? ': ' + v.comment : '');
        save();
      }
      closeModal();
      render();
      toast('Thanks for the feedback');
      return;
    }
    if (kind === 'rename') {
      const v = f.elements.title.value.trim();
      const c = getChat(ui.modal.id);
      if (!v) {
        ui.modal.values = { title: v };
        ui.modal.errors = { title: 'Chat name is required' };
        renderModal();
        return;
      }
      if (v.length > 80) {
        ui.modal.values = { title: v };
        ui.modal.errors = { title: 'Chat name must be 80 characters or fewer' };
        renderModal();
        return;
      }
      if (c) {
        c.title = v;
        c.renamed = true;
        save();
      }
      closeModal();
      render();
      toast('Chat renamed');
      return;
    }
    if (kind === 'profile') {
      const n = f.elements.name.value.trim(),
        o = f.elements.org.value.trim();
      const errs = {};
      if (!n) errs.name = 'Display name is required';
      else if (n.length < 2) errs.name = 'Display name must be at least 2 characters';
      else if (n.length > 40) errs.name = 'Display name must be 40 characters or fewer';
      if (!o) errs.org = 'Organization is required';
      ui.profileErr = errs;
      if (Object.keys(errs).length) {
        render();
        focusInvalid();
        return;
      }
      state.settings.displayName = n;
      state.settings.org = o;
      ui.profileErr = null;
      save();
      render();
      toast('Profile saved');
      return;
    }
    if (kind === 'forgot') {
      const em = f.elements.email.value.trim();
      if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) {
        ui.modal.values = { email: em };
        ui.modal.errors = { email: em ? 'Enter a valid email address' : 'Email is required' };
        renderModal();
        return;
      }
      closeModal();
      toast('If an account exists for ' + em + ', we sent a reset link.');
      return;
    }
  });

  /* =================== Keyboard =================== */
  const isTyping = (el) => el && (el.matches('input,textarea,select') || el.isContentEditable);
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const mod = e.ctrlKey || e.metaKey;
    if (t.id === 'login-password' || t.id === 'login-email') {
      const on = !!(e.getModifierState && e.getModifierState('CapsLock'));
      ui.login.capsOn = on;
      const w = $('#caps-warn');
      if (w) w.hidden = !on;
    }
    if (t.id === 'palette-input' && ui.palette) {
      const n = (ui.palette.items || []).length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (n) {
          ui.palette.idx = (ui.palette.idx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
          updatePalette();
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const it = ui.palette.items[ui.palette.idx];
        closePalette();
        if (it) it.run();
        return;
      }
    }
    if (t.id === 'composer-input') {
      if (ui.slash) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const n = ui.slash.items.length;
          ui.slash.idx = (ui.slash.idx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
          updateSlash(t);
          return;
        }
        if (
          (e.key === 'Enter' || e.key === 'Tab') &&
          !(e.key === 'Enter' && ui.slash.kind === 'cmd' && ui.slash.items.some((c) => c.cmd === t.value.trim()))
        ) {
          e.preventDefault();
          pickSlash(ui.slash.idx);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          ui.slash = null;
          const p = $('#slash-pop');
          if (p) p.hidden = true;
          return;
        }
      }
      if (e.key === 'Enter' && !e.isComposing && ((state.settings.enterToSend && !e.shiftKey && !mod) || mod)) {
        e.preventDefault();
        t.form.requestSubmit();
        return;
      }
    }
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (!session) return;
      ui.palette ? closePalette() : openPalette();
      return;
    }
    if (!session) return;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      go('new');
      focusComposerSoon();
      return;
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if (mod && e.key === '/') {
      e.preventDefault();
      openModal({ type: 'shortcuts' });
      return;
    }
    if (e.key === 'Escape') {
      if (ui.pop) {
        e.preventDefault();
        closePop();
        return;
      }
      if (ui.palette) {
        e.preventDefault();
        closePalette();
        return;
      }
      if (ui.modal) {
        e.preventDefault();
        closeModal();
        return;
      }
      if (ui.editing) {
        e.preventDefault();
        ui.editing = null;
        render();
        return;
      }
      if (ui.sideOpen) {
        e.preventDefault();
        ui.sideOpen = false;
        render();
        return;
      }
    }
    if (e.key === '/' && !mod && !isTyping(t) && !ui.modal && !ui.palette) {
      const c = $('#composer-input');
      if (c) {
        e.preventDefault();
        c.focus();
      }
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.target.id === 'login-password' || e.target.id === 'login-email') {
      const on = !!(e.getModifierState && e.getModifierState('CapsLock'));
      ui.login.capsOn = on;
      const w = $('#caps-warn');
      if (w) w.hidden = !on;
    }
  });

  /* =================== Drag and drop, scroll, routing =================== */
  ['dragenter', 'dragover'].forEach((ev) =>
    document.addEventListener(ev, (e) => {
      const z = e.target.closest && e.target.closest('[data-drop]');
      if (z) {
        e.preventDefault();
        z.classList.add('drag');
      }
    }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    document.addEventListener(ev, (e) => {
      const z = e.target.closest && e.target.closest('[data-drop]');
      if (!z) return;
      e.preventDefault();
      z.classList.remove('drag');
      if (ev === 'drop' && e.dataTransfer && e.dataTransfer.files.length) {
        const files = [...e.dataTransfer.files];
        const k = z.dataset.drop;
        if (k === 'builder') {
          const f = document.querySelector('[data-form="builder"]');
          if (f) ui.builder.values = readAgentForm(f, ui.builder.values);
          queueFiles(files);
        } else uploadFiles(files, k === 'global' ? ui.kb.uploadAgent : k);
      }
    }),
  );
  document.addEventListener(
    'scroll',
    (e) => {
      if (!e.target || e.target.id !== 'thread') return;
      const th = e.target;
      ui.stick = th.scrollHeight - th.scrollTop - th.clientHeight < 80;
      const j = $('#jump');
      if (j) j.hidden = ui.stick;
    },
    true,
  );
  // (Registered before the handler below, so it runs first.)
  let leaveConfigOk = false;
  // Runs before the app's own hashchange handlers: moving away from a Configuration tab with unsaved
  // edits goes back to it and asks first. The edits stay on screen until the user chooses.
  window.addEventListener(
    'hashchange',
    (e) => {
      if (leaveConfigOk) {
        leaveConfigOk = false;
        return;
      }
      const from = String(e.oldURL || '').split('#')[1] || '';
      if (!/^agent-[a-z0-9]+-config$/.test(from) || !session || !configDirty()) return;
      e.stopImmediatePropagation();
      const to = location.hash.slice(1);
      history.replaceState(null, '', '#' + from);
      ui.lastHash = location.hash;
      confirmBox(
        'Discard unsaved changes?',
        'You changed this agent’s settings but didn’t save them. Leave this page and discard the changes, or stay to keep editing.',
        'Discard changes',
        true,
        () => {
          ui.cfg = null;
          leaveConfigOk = true;
          location.hash = to;
        },
      );
      if (ui.modal) ui.modal.cancelLabel = 'Stay on page';
      renderModal();
    },
    true,
  );
  window.addEventListener('hashchange', () => {
    ui.sideOpen = false;
    ui.pop = null;
    ui.palette = null;
    ui.modal = null;
    ui.editing = null;
    ui.slash = null;
    ui.pasteErr = null;
    ui.pasteVal = null;
    ui.profileErr = null;
    ui.stick = true;
    const h = location.hash.slice(1);
    if (h !== 'create-agent') ui.builder = null;
    if (!/^agent-[a-z0-9]+-config$/.test(h)) ui.cfg = null;
    render();
  });
  window.addEventListener('popstate', () => {
    ui.stick = true;
  });
  window.addEventListener('resize', () => {
    if (ui.pop) closePop();
  });
  setInterval(() => {
    if (session) return;
    const L = ui.login;
    if (!L.lockUntil) return;
    const el = $('[data-testid="login-lockout"]');
    if (L.lockUntil > now()) {
      if (el)
        el.textContent =
          'Too many failed attempts. Try again in ' + Math.ceil((L.lockUntil - now()) / 1000) + ' seconds.';
    } else {
      L.lockUntil = 0;
      L.attempts = 0;
      L.banner = '';
      render();
    }
  }, 1000);

  /* =================== Roles, users, policy =================== */
  IC.chat = 'M5 5h14v10H9l-4 4z';
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const cap1 = (s) =>
    String(s || '')
      .charAt(0)
      .toUpperCase() + String(s || '').slice(1);
  function seedUsers() {
    const t = now();
    return [
      {
        id: 'u-admin',
        name: 'Aisha Admin',
        email: 'admin@demo.com',
        password: 'Admin@123',
        role: 'admin',
        provider: 'email',
        status: 'active',
        createdAt: t - 40 * DAY,
        lastLogin: null,
      },
      {
        id: 'u-user',
        name: 'Demo Consultant',
        email: 'consultant@demo.com',
        password: 'Test@123',
        role: 'user',
        provider: 'email',
        status: 'active',
        createdAt: t - 30 * DAY,
        lastLogin: null,
      },
      {
        id: 'u-suspended',
        name: 'Sam Suspended',
        email: 'suspended@demo.com',
        password: 'Test@123',
        role: 'user',
        provider: 'email',
        status: 'suspended',
        createdAt: t - 8 * DAY,
        lastLogin: null,
      },
    ];
  }
  function freshState() {
    return {
      v: 2,
      settings: defaultSettings(),
      agents: seedAgents().map((a) => Object.assign(a, { ownerId: 'u-admin' })),
      docs: seedDocs(),
      chats: [],
      prompts: seedPrompts(),
      schedules: seedSchedules(),
      checklists: {},
      usage: { questions: 0, liveCalls: 0 },
      users: seedUsers(),
      audit: [],
      policy: { allowLive: true, allowUploads: true, allowAgentCreate: true },
    };
  }
  if (!Array.isArray(state.users)) state.users = seedUsers();
  state.audit = state.audit || [];
  state.policy = Object.assign({ allowLive: true, allowUploads: true, allowAgentCreate: true }, state.policy || {});
  state.agents.forEach((a) => {
    if (!a.ownerId) a.ownerId = 'u-admin';
  });
  state.chats.forEach((c) => {
    if (!c.ownerId) c.ownerId = 'u-user';
  });
  if (session && !session.userId) session = null;
  ui.mode = 'ask';
  const me = () => (session ? state.users.find((u) => u.id === session.userId) || null : null);
  const isAdmin = () => {
    const u = me();
    return !!u && u.role === 'admin';
  };
  const liveAllowed = () => !!caps.sample && (isAdmin() || state.policy.allowLive);
  const canUpload = () => isAdmin() || state.policy.allowUploads;
  const canCreateAgent = () => isAdmin() || state.policy.allowAgentCreate;
  const canDeleteAgent = (a) => isAdmin() || (a && session && a.ownerId === session.userId);
  const myChats = () => state.chats.filter((c) => session && c.ownerId === session.userId);
  // Only an admin or the agent's owner can open an agent's page (settings, instructions, documents).
  const canViewAgent = (a) => isAdmin() || !!(a && session && a.ownerId === session.userId);
  const userByEmail = (e) =>
    state.users.find(
      (u) =>
        u.email.toLowerCase() ===
        String(e || '')
          .trim()
          .toLowerCase(),
    );
  function audit(action, detail, actor) {
    const u = actor || me();
    state.audit.unshift({
      id: uid('l'),
      ts: now(),
      actor: u ? u.email : ui.login.email || 'unknown',
      role: u ? u.role : '-',
      action,
      detail: detail || '',
    });
    if (state.audit.length > 500) state.audit.length = 500;
  }
  function dbAccessPill() {
    return (
      '<span class="pill ' +
      (isAdmin() ? 'role-admin' : '') +
      '" data-testid="db-access">' +
      (isAdmin() ? 'ERP Data: read and write' : 'ERP Data: read only') +
      '</span>'
    );
  }

  /* =================== SQL database (SQLite in the browser) =================== */
  let SQL = null,
    DB = null,
    dbReady = false,
    dbError = '';
  const DB_KEY = 'erp-copilot-db-v1';
  const TABLES = [
    'companies',
    'erp_modules',
    'chart_of_accounts',
    'partners',
    'items',
    'documents',
    'payments',
    'journal_entries',
    'financial_statements',
    'budgets',
    'fx_rates',
  ];
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) {
    const b = atob(s);
    const u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function seedDb() {
    const d = new SQL.Database();
    d.run('PRAGMA foreign_keys=ON;');
    d.exec(document.getElementById('seed-sql').textContent);
    return d;
  }
  async function initDb() {
    try {
      SQL = await initSqlJs();
      let saved = null;
      try {
        saved = localStorage.getItem(DB_KEY);
      } catch (e) {}
      if (saved) {
        try {
          DB = new SQL.Database(unb64(saved));
          DB.exec('SELECT COUNT(*) FROM companies');
        } catch (e) {
          DB = null;
        }
      }
      if (!DB) {
        DB = seedDb();
        saveDb(true);
      }
      DB.run('PRAGMA foreign_keys=ON;');
    } catch (e) {
      dbError = String((e && e.message) || e);
      DB = null;
    }
    dbReady = true;
  }
  function saveDb(silent) {
    try {
      localStorage.setItem(DB_KEY, b64(DB.export()));
    } catch (e) {
      if (!silent)
        toast('The database is too large for this browser’s storage, so changes won’t survive a reload.', 'error');
    }
    try {
      DB.run('PRAGMA foreign_keys=ON;');
    } catch (e) {}
  }
  function dbq(sql, params) {
    const r = DB.exec(sql, params || []);
    return r.length ? { cols: r[0].columns, rows: r[0].values } : { cols: [], rows: [] };
  }
  function dbq1(sql, params) {
    const r = dbq(sql, params);
    return r.rows[0] ? r.rows[0][0] : null;
  }
  function fillSql(sql, params) {
    let i = 0;
    return sql.replace(/\?/g, () => {
      const v = (params || [])[i++];
      return typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'";
    });
  }
  function fmtCell(v) {
    if (v == null) return '—';
    if (typeof v === 'number' && (Math.abs(v) >= 10000 || !Number.isInteger(v)))
      return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return String(v);
  }
  function mdTable(cols, rows, max) {
    max = max || 25;
    let s =
      '| ' +
      cols.map((c) => c.replace(/_/g, ' ')).join(' | ') +
      ' |\n|' +
      cols.map(() => '---').join('|') +
      '|\n' +
      rows
        .slice(0, max)
        .map((r) => '| ' + r.map((v) => fmtCell(v).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ') + ' |')
        .join('\n');
    if (rows.length > max)
      s += '\nShowing ' + max + ' of ' + rows.length + ' rows. Ask a narrower question or use **/sql** with LIMIT.';
    return s;
  }
  function companiesList() {
    return dbq('SELECT company_id,name,industry,country,erp_system,legacy_system,implementation_status FROM companies')
      .rows;
  }
  function findCompany(low) {
    const m = low.match(/\bc(\d{3})\b/);
    let best = null,
      bl = 0;
    for (const r of companiesList()) {
      const id = r[0].toLowerCase(),
        nm = r[1].toLowerCase();
      if (m && id === 'c' + m[1]) return r;
      if (low.includes(nm) && nm.length > bl) {
        best = r;
        bl = nm.length;
        continue;
      }
      const w = nm.split(' ')[0];
      if (w.length > 3 && w.length > bl && new RegExp('\\b' + w + '\\b').test(low)) {
        best = r;
        bl = w.length;
      }
    }
    return best;
  }
  const DENY = 'Your role has read-only access to the company database. Ask an admin to make this change.';
  function pending(verb, table, sql, params, count, summary, related, preview) {
    return {
      kind: 'db-write',
      text: summary + ' Review the change below, then confirm or cancel.',
      sql: fillSql(sql, params),
      pending: { verb, table, sql, params: params || [], count, summary, related: related || [], status: 'pending' },
      preview,
    };
  }
  function tablesAnswer() {
    const rows = TABLES.map((t) => [t, dbq1('SELECT COUNT(*) FROM ' + t)]);
    return {
      kind: 'db',
      text:
        'The company database has ' +
        plural(TABLES.length, 'table') +
        ':\n' +
        mdTable(['table', 'rows'], rows, 50) +
        '\nType **/schema invoices** to see a table’s columns.',
      sql: "SELECT name FROM sqlite_master WHERE type = 'table'",
    };
  }
  function schemaAnswer(t) {
    t = (t || '').toLowerCase();
    if (!t) return tablesAnswer();
    if (!TABLES.includes(t))
      return { kind: 'db-error', text: 'There’s no table called “' + t + '”. Type **/tables** to see them.' };
    const r = dbq('PRAGMA table_info(' + t + ')');
    return {
      kind: 'db',
      text:
        'Columns in **' +
        t +
        '**:\n' +
        mdTable(
          ['column', 'type', 'primary key'],
          r.rows.map((x) => [x[1], x[2], x[5] ? 'Yes' : '']),
          60,
        ),
      sql: 'PRAGMA table_info(' + t + ')',
    };
  }
  function sqlCommand(raw) {
    let sql = String(raw || '')
      .trim()
      .replace(/;+\s*$/, '');
    if (!sql) return { kind: 'db-error', text: 'The query is empty.' };
    if (/;/.test(sql.replace(/'[^']*'/g, ''))) return { kind: 'db-denied', text: 'Run one statement at a time.', sql };
    const verb = ((sql.match(/^\s*(\w+)/) || [])[1] || '').toLowerCase();
    if (verb === 'select' || verb === 'with' || /^pragma\s+table_info/i.test(sql)) {
      try {
        const r = dbq(sql);
        return {
          kind: 'db',
          text: r.rows.length
            ? 'The query returned ' + plural(r.rows.length, 'row') + '.\n' + mdTable(r.cols, r.rows, 50)
            : 'The query returned no rows.',
          sql,
          table: resultTable(r),
        };
      } catch (e) {
        return { kind: 'db-error', text: 'SQL error: ' + e.message, sql };
      }
    }
    if (!['delete', 'update', 'insert'].includes(verb))
      return {
        kind: 'db-denied',
        text: 'Only SELECT, INSERT, UPDATE and DELETE statements can run from chat. Schema changes aren’t allowed.',
        sql,
      };
    if (!isAdmin()) return { kind: 'db-denied', text: DENY, sql };
    const tbl = ((sql.match(/^\s*(?:delete\s+from|update|insert\s+into)\s+(\w+)/i) || [])[1] || '').toLowerCase();
    if (!TABLES.includes(tbl))
      return { kind: 'db-error', text: 'Unknown table “' + tbl + '”. Type **/tables** to see the tables.', sql };
    let count;
    try {
      if (verb === 'insert') count = 1;
      else {
        const w = sql.match(/\swhere\s([\s\S]+)$/i);
        count = dbq1('SELECT COUNT(*) FROM ' + tbl + (w ? ' WHERE ' + w[1] : ''));
      }
    } catch (e) {
      return { kind: 'db-error', text: 'SQL error: ' + e.message, sql };
    }
    if (!count) return { kind: 'db', text: 'No rows match, so nothing would change.', sql };
    return pending(
      verb,
      tbl,
      sql,
      [],
      count,
      (verb === 'delete' ? 'Delete ' : verb === 'update' ? 'Update ' : 'Insert ') +
        plural(count, 'row') +
        ' in **' +
        tbl +
        '**' +
        (verb === 'delete' && !/\swhere\s/i.test(sql) ? '. This removes every row in the table.' : '.'),
    );
  }
  function deleteIntent(t, low) {
    if (!isAdmin()) return { kind: 'db-denied', text: DENY };
    if (/\busers?\b/.test(low))
      return {
        kind: 'db',
        text: 'App users aren’t stored in the company database. Manage them in **Admin console › Users**.',
      };
    const map = {
      INV: ['documents', 'document_id'],
      BILL: ['documents', 'document_id'],
      CUS: ['partners', 'partner_id'],
      VEN: ['partners', 'partner_id'],
      ACC: ['chart_of_accounts', 'account_id'],
      ITM: ['items', 'item_id'],
      PAY: ['payments', 'payment_id'],
      JE: ['journal_entries', 'je_id'],
      MOD: ['erp_modules', 'module_id'],
      BUD: ['budgets', 'budget_id'],
      FS: ['financial_statements', 'fs_id'],
    };
    const idm = t.match(/\b(INV|BILL|CUS|VEN|ACC-C\d{3}|ITM|PAY|JE|MOD|BUD|FS)-\d+\b/i);
    if (idm) {
      const [tb, col] = map[idm[1].toUpperCase().replace(/^ACC-.*/, 'ACC')];
      const id = idm[0].toUpperCase();
      const row = dbq('SELECT * FROM ' + tb + ' WHERE ' + col + ' = ?', [id]);
      if (!row.rows.length)
        return { kind: 'db', text: 'I couldn’t find **' + id + '** in ' + tb + '. Nothing was deleted.' };
      const rel = [];
      if (tb === 'partners') {
        rel.push(['documents', dbq1('SELECT COUNT(*) FROM documents WHERE partner_id = ?', [id])]);
        rel.push([
          'payments',
          dbq1(
            'SELECT COUNT(*) FROM payments p JOIN documents d ON d.document_id = p.document_id WHERE d.partner_id = ?',
            [id],
          ),
        ]);
      }
      if (tb === 'documents') rel.push(['payments', dbq1('SELECT COUNT(*) FROM payments WHERE document_id = ?', [id])]);
      if (tb === 'chart_of_accounts')
        rel.push(['journal_entries', dbq1('SELECT COUNT(*) FROM journal_entries WHERE account_id = ?', [id])]);
      return pending(
        'delete',
        tb,
        'DELETE FROM ' + tb + ' WHERE ' + col + ' = ?',
        [id],
        1,
        'Delete **' + id + '** from ' + tb + '.',
        rel.filter((r) => r[1]),
        mdTable(row.cols, row.rows),
      );
    }
    const co = findCompany(low);
    const sm = low.match(/\b(partially paid|pending approval|paid|overdue|open|approved)\s+(invoices|bills)\b/);
    if (sm) {
      const tb = 'documents',
        noun = sm[2].slice(0, -1),
        st = sm[1].replace(/\b\w/g, (c) => c.toUpperCase());
      const params = [cap1(noun), st];
      let sql = 'DELETE FROM documents WHERE doc_type = ? AND status = ?';
      if (co) {
        sql += ' AND company_id = ?';
        params.push(co[0]);
      }
      const n = dbq1(sql.replace(/^DELETE/, 'SELECT COUNT(*)'), params);
      if (!n)
        return { kind: 'db', text: 'No ' + sm[0] + ' found' + (co ? ' for ' + co[1] : '') + '. Nothing was deleted.' };
      return pending(
        'delete',
        tb,
        sql,
        params,
        n,
        'Delete ' + plural(n, sm[1] + ' ' + noun) + (co ? ' for **' + co[1] + '**' : ' across all companies') + '.',
      );
    }
    if (co) {
      const rel = TABLES.filter((x) => x !== 'companies' && x !== 'fx_rates')
        .map((x) => [x, dbq1('SELECT COUNT(*) FROM ' + x + ' WHERE company_id = ?', [co[0]])])
        .filter((r) => r[1]);
      const row = dbq(
        'SELECT company_id,name,industry,country,erp_system,implementation_status FROM companies WHERE company_id = ?',
        [co[0]],
      );
      return pending(
        'delete',
        'companies',
        'DELETE FROM companies WHERE company_id = ?',
        [co[0]],
        1,
        'Delete company **' + co[1] + '** (' + co[0] + ') and all of its related records.',
        rel,
        mdTable(row.cols, row.rows),
      );
    }
    return {
      kind: 'db',
      text: 'I couldn’t tell which record to delete. Include an ID such as INV-10005, BILL-20010, CUS-0004 or VEN-0003, a company code like C007, or a phrase like “delete overdue invoices for Acme Manufacturing”.',
    };
  }
  function updateIntent(t, low) {
    if (!isAdmin()) return { kind: 'db-denied', text: DENY };
    let m = t.match(/\b(INV-\d+|BILL-\d+)\b[\s\S]*?\b(paid|overdue|open|approved)\b/i);
    if (m) {
      const id = m[1].toUpperCase(),
        S = cap1(m[2].toLowerCase());
      const tb = 'documents',
        col = 'document_id';
      if (!dbq1('SELECT COUNT(*) FROM ' + tb + ' WHERE ' + col + ' = ?', [id]))
        return { kind: 'db', text: 'I couldn’t find **' + id + '**. Nothing was changed.' };
      return pending(
        'update',
        tb,
        'UPDATE ' + tb + ' SET status = ? WHERE ' + col + ' = ?',
        [S, id],
        1,
        'Set the status of **' + id + '** to ' + S + '.',
      );
    }
    m = t.match(/credit limit (?:of|for) (CUS-\d+) to \$?([\d,]+)/i);
    if (m) {
      const id = m[1].toUpperCase(),
        v = +m[2].replace(/,/g, '');
      if (!dbq1("SELECT COUNT(*) FROM partners WHERE partner_id = ? AND partner_type = 'Customer'", [id]))
        return { kind: 'db', text: 'I couldn’t find **' + id + '**. Nothing was changed.' };
      return pending(
        'update',
        'partners',
        'UPDATE partners SET credit_limit = ? WHERE partner_id = ?',
        [v, id],
        1,
        'Set the credit limit of **' + id + '** to ' + v.toLocaleString('en-US') + '.',
      );
    }
    return {
      kind: 'db',
      text: 'I can mark invoices or bills (“mark INV-10005 as paid”) and change customer credit limits (“update credit limit of CUS-0003 to 50000”). For other changes use **/sql UPDATE …**.',
    };
  }
  // Customers/vendors live in partners and invoices/bills in documents, told apart by a type column.
  // Returns [table, extra WHERE clause on alias x] for a chat entity.
  function entitySource(entity) {
    const typed = {
      invoices: ['documents', "x.doc_type = 'Invoice'"],
      bills: ['documents', "x.doc_type = 'Bill'"],
      customers: ['partners', "x.partner_type = 'Customer'"],
      vendors: ['partners', "x.partner_type = 'Vendor'"],
    }[entity];
    return typed ? [typed[0], ' AND ' + typed[1]] : [entity, ''];
  }
  function readIntent(low) {
    const co = findCompany(low);
    const ym = low.match(/\b(20[12]\d)\b/);
    const LY = dbq1('SELECT MAX(fiscal_year) FROM financial_statements') || 2025;
    const year = ym ? +ym[1] : null;
    const nm = low.match(/\btop\s+(\d+)/);
    const n = nm ? Math.min(+nm[1], 50) : 5;
    const ent = [
      ['invoice', 'invoices'],
      ['receivable', 'invoices'],
      ['bill', 'bills'],
      ['vendor', 'vendors'],
      ['supplier', 'vendors'],
      ['customer', 'customers'],
      ['item', 'items'],
      ['product', 'items'],
      ['chart of account', 'chart_of_accounts'],
      ['coa', 'chart_of_accounts'],
      ['journal', 'journal_entries'],
      ['payment', 'payments'],
      ['module', 'erp_modules'],
      ['budget', 'budgets'],
      ['partner', 'partners'],
      ['document', 'documents'],
      ['compan', 'companies'],
    ].find((e) => new RegExp('\\b' + e[0]).test(low));
    const metric = [
      ['net income', 'net_income'],
      ['profit', 'net_income'],
      ['ebitda', 'ebitda'],
      ['gross margin', 'gross_profit'],
      ['revenue', 'revenue'],
      ['sales', 'revenue'],
      ['turnover', 'revenue'],
      ['assets', 'total_assets'],
      ['liabilit', 'total_liabilities'],
      ['cash', 'cash'],
      ['equity', 'equity'],
    ].find((e) => low.includes(e[0]));
    const isFin = !!metric || /financ|p&l|balance sheet|income statement|loss/.test(low);
    const R = (text, sql, params, max) => {
      try {
        const r = dbq(sql, params || []);
        return {
          kind: 'db',
          text: r.rows.length ? text + '\n' + mdTable(r.cols, r.rows, max || 25) : 'No matching records found.',
          sql: fillSql(sql, params),
          table: resultTable(r),
        };
      } catch (e) {
        return { kind: 'db-error', text: 'SQL error: ' + e.message, sql };
      }
    };
    const stM = low.match(/\b(overdue|open|paid|partially paid|unpaid|outstanding|pending approval)\b/);
    const stWhere = () => {
      if (!stM) return ['', []];
      const s = stM[1];
      if (s === 'unpaid' || s === 'outstanding') return [" AND x.status IN ('Open','Overdue','Partially Paid')", []];
      return [' AND x.status = ?', [s.replace(/\b\w/g, (c) => c.toUpperCase())]];
    };
    if (co) {
      const cid = co[0],
        nm2 = co[1];
      if (/how many|count|number of/.test(low) && ent && ent[1] !== 'companies') {
        const [w, p] = stWhere();
        const [tb, tw] = entitySource(ent[1]);
        const isDoc = ent[1] === 'invoices' || ent[1] === 'bills';
        const countSql = 'SELECT COUNT(*) FROM ' + tb + ' x WHERE x.company_id = ?' + tw + (isDoc ? w : '');
        const countParams = [cid].concat(isDoc ? p : []);
        const c = dbq1(countSql, countParams);
        return {
          kind: 'db',
          text: '**' + nm2 + '** has **' + c + '** ' + (stM ? stM[1] + ' ' : '') + ent[1].replace(/_/g, ' ') + '.',
          sql: fillSql(countSql, countParams),
        };
      }
      if (ent && ent[1] === 'invoices') {
        const [w, p] = stWhere();
        const tot =
          dbq1(
            "SELECT SUM(total) FROM documents x WHERE x.company_id = ? AND x.doc_type = 'Invoice'" + w,
            [cid].concat(p),
          ) || 0;
        return R(
          (stM ? cap1(stM[1]) + ' i' : 'I') +
            'nvoices for **' +
            nm2 +
            '** total **' +
            fmtCell(tot) +
            '** (' +
            dbq1('SELECT currency FROM companies WHERE company_id = ?', [cid]) +
            '):',
          "SELECT x.document_id AS invoice_id, c.name AS customer, x.doc_date AS invoice_date, x.due_date, x.total, x.status FROM documents x JOIN partners c ON c.partner_id = x.partner_id WHERE x.company_id = ? AND x.doc_type = 'Invoice'" +
            w +
            ' ORDER BY x.due_date DESC',
          [cid].concat(p),
        );
      }
      if (ent && ent[1] === 'bills') {
        const [w, p] = stWhere();
        return R(
          (stM ? cap1(stM[1]) + ' b' : 'B') + 'ills for **' + nm2 + '**:',
          "SELECT x.document_id AS bill_id, v.name AS vendor, x.doc_date AS bill_date, x.due_date, x.total, x.status, x.approver FROM documents x JOIN partners v ON v.partner_id = x.partner_id WHERE x.company_id = ? AND x.doc_type = 'Bill'" +
            w +
            ' ORDER BY x.due_date DESC',
          [cid].concat(p),
        );
      }
      if (isFin && !ent) {
        const yw = year ? ' AND fiscal_year = ?' : '';
        const p = year ? [cid, year] : [cid];
        if (metric && year) {
          const v = dbq1(
            'SELECT ' + metric[1] + ' FROM financial_statements WHERE company_id = ? AND fiscal_year = ?',
            p,
          );
          if (v == null) return { kind: 'db', text: 'There’s no ' + year + ' financial data for **' + nm2 + '**.' };
          const cur = dbq1('SELECT currency FROM companies WHERE company_id = ?', [cid]);
          const r = R(
            '**' +
              nm2 +
              '**’s ' +
              metric[0] +
              ' in FY' +
              year +
              ' was **' +
              cur +
              ' ' +
              fmtCell(v) +
              '**. Full statement:',
            'SELECT fiscal_year, currency, revenue, gross_profit, ebitda, net_income, total_assets, cash FROM financial_statements WHERE company_id = ?' +
              yw,
            p,
          );
          return r;
        }
        return R(
          'Financial statements for **' + nm2 + '**' + (year ? ' (FY' + year + ')' : '') + ':',
          'SELECT fiscal_year, currency, revenue, cogs, gross_profit, operating_expenses, ebitda, net_income, total_assets, total_liabilities, equity, cash FROM financial_statements WHERE company_id = ?' +
            yw +
            ' ORDER BY fiscal_year',
          p,
        );
      }
      const simple = {
        customers:
          "SELECT partner_id AS customer_id, name, country, credit_limit, payment_terms, status FROM partners WHERE company_id = ? AND partner_type = 'Customer'",
        vendors:
          "SELECT partner_id AS vendor_id, name, category, payment_terms, tax_id, status FROM partners WHERE company_id = ? AND partner_type = 'Vendor'",
        partners:
          'SELECT partner_id, partner_type, name, country, payment_terms, status FROM partners WHERE company_id = ? ORDER BY partner_type, partner_id',
        documents:
          'SELECT x.document_id, x.doc_type, p.name AS partner, x.doc_date, x.due_date, x.total, x.status FROM documents x JOIN partners p ON p.partner_id = x.partner_id WHERE x.company_id = ? ORDER BY x.doc_date DESC',
        items:
          'SELECT item_id, sku, name, item_type, unit_price, unit_cost, qty_on_hand FROM items WHERE company_id = ?',
        chart_of_accounts:
          'SELECT account_number, account_name, account_type, account_subtype, is_active FROM chart_of_accounts WHERE company_id = ? ORDER BY account_number',
        journal_entries:
          'SELECT j.je_id, j.je_date, a.account_number, a.account_name, j.memo, j.debit, j.credit FROM journal_entries j JOIN chart_of_accounts a ON a.account_id = j.account_id WHERE j.company_id = ? ORDER BY j.je_date DESC',
        payments:
          "SELECT p.payment_id, CASE d.doc_type WHEN 'Invoice' THEN 'Inbound' ELSE 'Outbound' END AS direction, p.document_id, pt.name AS partner, p.payment_date, p.amount, p.method FROM payments p JOIN documents d ON d.document_id = p.document_id JOIN partners pt ON pt.partner_id = d.partner_id WHERE p.company_id = ? ORDER BY p.payment_date DESC",
        erp_modules:
          'SELECT module_id, module_name, status, licenses, go_live_date FROM erp_modules WHERE company_id = ?',
        budgets:
          'SELECT fiscal_year, department, budget_amount, actual_amount, ROUND(actual_amount - budget_amount, 2) AS variance FROM budgets WHERE company_id = ? ORDER BY fiscal_year, department',
      };
      if (ent && simple[ent[1]])
        return R(cap1(ent[1].replace(/_/g, ' ')) + ' for **' + nm2 + '**:', simple[ent[1]], [cid], 40);
      const prof = dbq('SELECT * FROM companies WHERE company_id = ?', [cid]);
      const fs = dbq(
        'SELECT fiscal_year, currency, revenue, net_income, cash FROM financial_statements WHERE company_id = ? ORDER BY fiscal_year',
        [cid],
      );
      const mods = dbq('SELECT module_name, status FROM erp_modules WHERE company_id = ?', [cid]);
      return {
        kind: 'db',
        text:
          '**' +
          nm2 +
          '** (' +
          cid +
          ') company profile:\n' +
          mdTable(
            ['field', 'value'],
            prof.cols.map((c, i) => [c, prof.rows[0][i]]),
            30,
          ) +
          '\n**Financial summary**\n' +
          mdTable(fs.cols, fs.rows) +
          '\n**ERP modules**: ' +
          mods.rows.map((r) => r[0] + ' (' + r[1] + ')').join(', ') +
          '.',
        sql: fillSql('SELECT * FROM companies WHERE company_id = ?', [cid]),
      };
    }
    const fy = year || LY;
    if (isFin && /\btop\b|highest|largest|biggest|best|most|rank|lowest|least|worst|loss/.test(low)) {
      const col = metric ? metric[1] : 'revenue';
      const lossOnly = /loss|negative/.test(low) && !metric;
      const asc = /lowest|least|worst/.test(low) || lossOnly;
      return R(
        'Companies ranked by ' +
          (lossOnly ? 'net loss' : metric ? metric[0] : 'revenue') +
          ' in FY' +
          fy +
          ', converted to USD with fx_rates:',
        'SELECT c.name, f.currency, f.' +
          (lossOnly ? 'net_income' : col) +
          ', ROUND(f.' +
          (lossOnly ? 'net_income' : col) +
          ' * x.usd_rate, 0) AS usd_equivalent FROM financial_statements f JOIN companies c ON c.company_id = f.company_id JOIN fx_rates x ON x.currency = f.currency WHERE f.fiscal_year = ?' +
          (lossOnly ? ' AND f.net_income < 0' : '') +
          ' ORDER BY usd_equivalent ' +
          (asc ? 'ASC' : 'DESC') +
          ' LIMIT ' +
          n,
        [fy],
      );
    }
    const grp = low.match(/\bby (industry|country|erp|status|legacy)/);
    if (grp && (isFin || (ent && ent[1] === 'companies'))) {
      const g = {
        industry: 'c.industry',
        country: 'c.country',
        erp: 'c.erp_system',
        status: 'c.implementation_status',
        legacy: 'c.legacy_system',
      }[grp[1]];
      return R(
        (metric ? cap1(metric[0]) : 'Revenue') + ' by ' + grp[1] + ' in FY' + fy + ' (USD):',
        'SELECT ' +
          g +
          ' AS ' +
          grp[1] +
          ', COUNT(*) AS companies, ROUND(SUM(f.' +
          (metric ? metric[1] : 'revenue') +
          ' * x.usd_rate), 0) AS total_usd FROM financial_statements f JOIN companies c ON c.company_id = f.company_id JOIN fx_rates x ON x.currency = f.currency WHERE f.fiscal_year = ? GROUP BY ' +
          g +
          ' ORDER BY total_usd DESC',
        [fy],
      );
    }
    if (ent && (ent[1] === 'invoices' || ent[1] === 'bills') && stM) {
      const [w, p] = stWhere();
      const tb = ent[1];
      return R(
        cap1(stM[1]) + ' ' + tb + ' by company:',
        'SELECT c.name, c.currency, COUNT(*) AS ' +
          tb +
          ', ROUND(SUM(x.total), 2) AS total FROM documents x JOIN companies c ON c.company_id = x.company_id WHERE 1 = 1' +
          entitySource(tb)[1] +
          w +
          ' GROUP BY c.company_id ORDER BY COUNT(*) DESC',
        p,
        40,
      );
    }
    if (ent && ent[1] === 'budgets' && /over|exceed|variance/.test(low))
      return R(
        'Departments over budget in FY' + fy + ':',
        'SELECT c.name, b.department, b.budget_amount, b.actual_amount, ROUND(b.actual_amount - b.budget_amount, 2) AS overrun FROM budgets b JOIN companies c ON c.company_id = b.company_id WHERE b.fiscal_year = ? AND b.actual_amount > b.budget_amount ORDER BY overrun DESC',
        [fy],
        30,
      );
    if (/go[- ]?live/.test(low))
      return R(
        'Go-live dates:',
        'SELECT name, erp_system, implementation_status, go_live_date FROM companies ORDER BY go_live_date' +
          (/upcoming|next|future/.test(low) ? '' : ''),
        [],
        40,
      );
    const filt = [];
    const params = [];
    const erp = [
      ['netsuite', 'NetSuite'],
      ['s/4hana', 'SAP S/4HANA'],
      ['sap', 'SAP S/4HANA'],
      ['dynamics', 'Microsoft Dynamics 365'],
      ['oracle', 'Oracle Fusion'],
      ['sage', 'Sage Intacct'],
      ['odoo', 'Odoo'],
    ].find((e) => low.includes(e[0]));
    const leg = [
      ['zoho', 'Zoho Books'],
      ['quickbooks', 'QuickBooks Online'],
      ['tally', 'Tally ERP'],
      ['xero', 'Xero'],
      ['business one', 'SAP Business One'],
      ['excel', 'Excel'],
    ].find((e) => low.includes(e[0]));
    if (leg) {
      filt.push('legacy_system = ?');
      params.push(leg[1]);
    } else if (erp) {
      filt.push('erp_system = ?');
      params.push(erp[1]);
    }
    dbq('SELECT DISTINCT country FROM companies').rows.forEach((r) => {
      if (low.includes(r[0].toLowerCase())) {
        filt.push('country = ?');
        params.push(r[0]);
      }
    });
    if (/\busa?\b|america/.test(low) && !params.includes('United States')) {
      filt.push('country = ?');
      params.push('United States');
    }
    dbq('SELECT DISTINCT industry FROM companies').rows.forEach((r) => {
      if (low.includes(r[0].toLowerCase())) {
        filt.push('industry = ?');
        params.push(r[0]);
      }
    });
    const st = ['in progress', 'hypercare', 'planning', 'uat', 'live'].find((s) =>
      new RegExp('\\b' + s + '\\b').test(low),
    );
    if (st && ((ent && ent[1] === 'companies') || /project|implementation/.test(low))) {
      filt.push('implementation_status = ?');
      params.push(st === 'uat' ? 'UAT' : st.replace(/\b\w/g, (c) => c.toUpperCase()));
    }
    if (filt.length || (ent && ent[1] === 'companies')) {
      const where = filt.length ? ' WHERE ' + filt.join(' AND ') : '';
      if (/how many|count|number of/.test(low)) {
        const c = dbq1('SELECT COUNT(*) FROM companies' + where, params);
        return {
          kind: 'db',
          text:
            '**' +
            c +
            '** ' +
            (c === 1 ? 'company matches' : 'companies match') +
            (filt.length ? ' (' + params.join(', ') + ')' : '') +
            '.',
          sql: fillSql('SELECT COUNT(*) FROM companies' + where, params),
        };
      }
      return R(
        (filt.length ? 'Companies matching ' + params.join(', ') : 'All companies') + ':',
        'SELECT company_id, name, industry, country, erp_system, legacy_system, implementation_status, go_live_date FROM companies' +
          where +
          ' ORDER BY company_id',
        params,
        40,
      );
    }
    if (ent && /how many|count|number of/.test(low)) {
      const [tb, tw] = entitySource(ent[1]);
      const countSql = 'SELECT COUNT(*) FROM ' + tb + ' x' + (tw ? ' WHERE' + tw.replace(/^ AND/, '') : '');
      const c = dbq1(countSql);
      return {
        kind: 'db',
        text: 'There are **' + c + '** ' + ent[1].replace(/_/g, ' ') + ' in the database.',
        sql: countSql,
      };
    }
    if (ent && /\b(list|show|all|which|recent|latest)\b/.test(low) && ent[1] !== 'companies') {
      const [tb, tw] = entitySource(ent[1]);
      return R(
        'Latest ' + ent[1].replace(/_/g, ' ') + ' across companies:',
        'SELECT x.*, c.name AS company FROM ' +
          tb +
          ' x JOIN companies c ON c.company_id = x.company_id WHERE 1 = 1' +
          tw +
          ' LIMIT 25',
        [],
      );
    }
    return null;
  }
  /* ---------- Operations briefing and overdue worklists (dashboard "AI Command Center") ---------- */
  const usdText = (n) => (n < 0 ? '-$' : '$') + Math.round(Math.abs(n || 0)).toLocaleString('en-US');
  // Overdue invoices (receivables) or bills (payables), in priority order. Priority: High = $50,000 or
  // more (USD equivalent) or over 90 days overdue; Medium = $15,000 or more or over 30 days; else Low.
  // Overdue = unpaid (not Paid / Void / Cancelled / Draft) and due before today in the business time zone.
  const businessToday = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const overdueSql = (a) =>
    `LOWER(COALESCE(${a}status, '')) NOT IN ('paid','void','voided','cancelled','canceled','draft')` +
    ` AND COALESCE(${a}due_date, '') <> '' AND ${a}due_date < ?`;
  function overdueWorklist(docType, companyId) {
    const inv = docType === 'Invoice';
    const base =
      'SELECT d.document_id AS ' +
      (inv ? 'invoice_id' : 'bill_id') +
      ', c.name AS company, d.partner_id AS ' +
      (inv ? 'customer_id' : 'vendor_id') +
      ', p.name AS ' +
      (inv ? 'customer' : 'vendor') +
      ', d.due_date, MAX(0, CAST(julianday(?) - julianday(d.due_date) AS INTEGER)) AS days_overdue, d.total, c.currency, ROUND(d.total * COALESCE(x.usd_rate, 1), 2) AS usd_equivalent FROM documents d JOIN companies c ON c.company_id = d.company_id LEFT JOIN partners p ON p.partner_id = d.partner_id LEFT JOIN fx_rates x ON x.currency = c.currency WHERE d.doc_type = ? AND ' +
      overdueSql('d.') +
      (companyId ? ' AND d.company_id = ?' : '');
    const sql =
      "SELECT CASE WHEN usd_equivalent >= 50000 OR days_overdue > 90 THEN 'High' WHEN usd_equivalent >= 15000 OR days_overdue > 30 THEN 'Medium' ELSE 'Low' END AS priority, * FROM (" +
      base +
      ") ORDER BY CASE priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, usd_equivalent DESC, days_overdue DESC";
    const today = businessToday();
    const params = companyId ? [today, docType, today, companyId] : [today, docType, today];
    const r = dbq(sql, params);
    const col = (name) => r.cols.indexOf(name);
    const usdI = col('usd_equivalent');
    const byCompany = {};
    r.rows.forEach((row) => (byCompany[row[col('company')]] = (byCompany[row[col('company')]] || 0) + row[usdI]));
    const top = Object.entries(byCompany).sort((a, b) => b[1] - a[1])[0] || null;
    const count = (p) => r.rows.filter((row) => row[0] === p).length;
    return {
      r,
      sql: fillSql(sql, params),
      total: r.rows.reduce((s, row) => s + (row[usdI] || 0), 0),
      companies: Object.keys(byCompany).length,
      topCompany: top,
      high: count('High'),
      medium: count('Medium'),
      low: count('Low'),
      col,
    };
  }
  function worklistAnswer(docType, low) {
    const inv = docType === 'Invoice';
    const co = findCompany(low);
    const w = overdueWorklist(docType, co && co[0]);
    const noun = inv ? 'invoice' : 'bill';
    const where = co ? ' for **' + co[1] + '**' : '';
    if (!w.r.rows.length)
      return {
        kind: 'db',
        insight: inv ? 'receivables' : 'payables',
        text:
          '**No issues found.** There are no overdue ' +
          noun +
          's' +
          where +
          ', so nothing needs ' +
          (inv ? 'collection' : 'payment') +
          ' follow-up right now.',
        sql: w.sql,
      };
    const first = w.r.rows[0];
    const summary =
      '**' +
      plural(w.r.rows.length, 'overdue ' + noun) +
      '**' +
      where +
      ' worth about **' +
      usdText(w.total) +
      '** (USD equivalent)' +
      (co ? '' : ' across ' + plural(w.companies, 'company', 'companies')) +
      ', listed in ' +
      (inv ? 'collection' : 'payment') +
      ' priority order: **' +
      w.high +
      ' High**, ' +
      w.medium +
      ' Medium, ' +
      w.low +
      ' Low.';
    const start =
      (inv ? 'Start collections with **' : 'Pay or agree a date for **') +
      first[1] +
      '** (' +
      first[4] +
      ', ' +
      first[2] +
      '): ' +
      usdText(first[w.col('usd_equivalent')]) +
      ', ' +
      plural(first[w.col('days_overdue')], 'day') +
      ' overdue.';
    const table = mdTable(
      w.r.cols,
      w.r.rows.map((row) => row.map((v, i) => (i === w.col('usd_equivalent') ? usdText(v) : v))),
      25,
    );
    const rule =
      '**Priority:** High = $50,000 or more (USD equivalent) or over 90 days overdue; Medium = $15,000 or more or over 30 days; Low = the rest.';
    return {
      kind: 'db',
      insight: inv ? 'receivables' : 'payables',
      text: summary + '\n' + start + '\n' + table + '\n' + rule,
      facts: summary + '\n' + start + '\n' + rule,
      appendix: table + '\n' + rule,
      sql: w.sql,
      table: resultTable(w.r),
    };
  }
  function briefingAnswer() {
    const asOf = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    const rec = overdueWorklist('Invoice');
    const pay = overdueWorklist('Bill');
    const loss = dbq(
      'SELECT f.company_id, c.name AS company, f.fiscal_year, f.currency, f.net_income, ROUND(f.net_income * COALESCE(x.usd_rate, 1), 2) AS usd_equivalent FROM financial_statements f JOIN companies c ON c.company_id = f.company_id LEFT JOIN fx_rates x ON x.currency = f.currency WHERE f.net_income < 0 ORDER BY usd_equivalent',
    );
    const lossCompanies = new Set(loss.rows.map((r) => r[0])).size;
    const nRec = rec.r.rows.length,
      nPay = pay.r.rows.length;
    const counts = { receivables: nRec, payables: nPay, lossMaking: lossCompanies };
    const head = '**Operations briefing** · ERP data as of ' + asOf;
    if (!nRec && !nPay && !lossCompanies)
      return {
        kind: 'db',
        insight: 'briefing',
        counts,
        text:
          head +
          '\n\n**No issues found.** There are no overdue invoices, no overdue bills and no companies reporting a net loss. No action is needed right now.',
      };
    const top5 = (w, idName, partyName) =>
      mdTable(
        ['priority', idName, 'company', partyName, 'days overdue', 'usd equivalent'],
        w.r.rows
          .slice(0, 5)
          .map((row) => [
            row[0],
            row[1],
            row[2],
            row[4],
            row[w.col('days_overdue')],
            usdText(row[w.col('usd_equivalent')]),
          ]),
        5,
      );
    const section = (title, w, noun, idName, partyName) =>
      '**' +
      title +
      '**\n' +
      (w.r.rows.length
        ? plural(w.r.rows.length, 'overdue ' + noun) +
          ' worth about **' +
          usdText(w.total) +
          '** (USD equivalent) across ' +
          plural(w.companies, 'company', 'companies') +
          ' · ' +
          w.high +
          ' High priority. Most exposed: **' +
          w.topCompany[0] +
          '** (' +
          usdText(w.topCompany[1]) +
          ').\n' +
          top5(w, idName, partyName)
        : 'None. No ' + noun + 's are overdue.');
    const lossText =
      '**Companies with a net loss**\n' +
      (lossCompanies
        ? plural(lossCompanies, 'company', 'companies') +
          ' reported a negative net income:\n' +
          mdTable(
            ['company id', 'company', 'fiscal year', 'currency', 'net income', 'usd equivalent'],
            loss.rows.map((r) => [r[0], r[1], r[2], r[3], r[4], usdText(r[5])]),
            10,
          )
        : 'None. Every company reports a positive net income.');
    const actions = [];
    if (nRec) {
      const f = rec.r.rows[0];
      actions.push(
        'Collect overdue receivables first at **' +
          rec.topCompany[0] +
          '**: chase **' +
          f[1] +
          '** (' +
          f[4] +
          ', ' +
          usdText(f[rec.col('usd_equivalent')]) +
          ', ' +
          plural(f[rec.col('days_overdue')], 'day') +
          ' overdue) and the other ' +
          plural(rec.high, 'High-priority invoice') +
          '.',
      );
    }
    if (nPay) {
      const f = pay.r.rows[0];
      actions.push(
        'Clear the ' +
          plural(pay.high, 'High-priority overdue bill') +
          ', starting with **' +
          f[1] +
          '** to ' +
          f[4] +
          ' (' +
          usdText(f[pay.col('usd_equivalent')]) +
          '), to avoid late fees and supplier holds.',
      );
    }
    if (lossCompanies) {
      const worst = loss.rows[0];
      actions.push(
        'Review **' +
          worst[1] +
          '** (FY' +
          worst[2] +
          ' net loss of about ' +
          usdText(worst[5]) +
          '): compare costs and margins with the previous year and agree a recovery plan.',
      );
    }
    if (actions.length < 3 && nRec > 1)
      actions.push('Send reminders for the remaining ' + plural(nRec - 1, 'overdue invoice') + ' in priority order.');
    if (actions.length < 3 && nPay > 1)
      actions.push('Schedule the remaining ' + plural(nPay - 1, 'overdue bill') + ' in the next payment run.');
    const text = [
      head,
      section('Overdue receivables', rec, 'invoice', 'invoice id', 'customer'),
      section('Overdue payables', pay, 'bill', 'bill id', 'vendor'),
      lossText,
      '**Top priority actions**\n' +
        actions
          .slice(0, 3)
          .map((a, i) => i + 1 + '. ' + a)
          .join('\n'),
    ].join('\n\n');
    return { kind: 'db', insight: 'briefing', counts, text };
  }
  // Recognises the dashboard prompts (and similar questions) that need a briefing or a worklist.
  function insightAnswer(text) {
    if (!DB) return null;
    const low = String(text || '')
      .trim()
      .toLowerCase();
    if (low.startsWith('/')) return null;
    try {
      if (/\b(executive|operations?|daily|ops)\s+briefing\b|^\s*(generate|create|give me)\b.*\bbriefing\b/.test(low))
        return briefingAnswer();
      const ranked = /\b(analy[sz]e|rank|priorit|collect|worklist|follow[- ]?up)/.test(low);
      if (/\boverdue\b|\bpast (their |its |the )?due date\b/.test(low) && ranked) {
        if (/\b(invoices?|receivables?)\b/.test(low)) return worklistAnswer('Invoice', low);
        if (/\b(bills?|payables?)\b/.test(low)) return worklistAnswer('Bill', low);
      }
    } catch (e) {
      return { kind: 'db-error', text: 'Database error: ' + e.message };
    }
    return null;
  }
  // With Nova Live on, the AI writes the briefing or worklist summary from the figures computed above.
  async function liveInsight(chat, msg, q, res) {
    applyRes(msg, res);
    patchMsg(chat, msg);
    const ctl = new AbortController();
    if (ui.gen) ui.gen.ctl = ctl;
    const isBrief = res.insight === 'briefing';
    const prompt = [
      'You are an ERP finance analyst. Answer the request using ONLY the facts below, which were computed from the live ERP database a moment ago.',
      'Keep every ID, name, amount, count, priority and date exactly as given. Do not invent figures. If a section says None or No issues found, say there is nothing to report for it.',
      isBrief
        ? 'Write an executive briefing: one short paragraph per area (receivables, payables, loss-making companies), keep the tables, then the three highest-priority actions as a numbered list. Under 350 words.'
        : 'Write 2 to 4 sentences summarising the worklist and what to do first. Do not repeat the table; it is shown under your answer.',
      'Plain text with **bold** labels, "- " bullets and simple markdown tables. No headings.',
      'Request: ' + q,
      'Facts:\n' + (res.facts || res.text),
    ].join('\n\n');
    try {
      const r = await caps.sample(prompt, {
        signal: ctl.signal,
        modelTier: liveTier(),
        cache: false,
        onText: ({ text }) => {
          if (msg.status === 'stopped') return;
          msg.status = 'streaming';
          msg.text = text;
          patchMsg(chat, msg);
        },
      });
      if (msg.status === 'stopped' || !ui.gen || ui.gen.msgId !== msg.id) return;
      state.usage.liveCalls++;
      const body = String((r && r.text) || '').trim();
      msg.text = body ? body + (res.appendix ? '\n\n' + res.appendix : '') : res.text;
      finishGen(chat, msg);
    } catch (err) {
      if (msg.status === 'stopped' || !ui.gen || ui.gen.msgId !== msg.id) return;
      if (err && err.code === 'not_granted') {
        caps.sample = null;
        ui.model = 'local';
      }
      if (err && err.code === 'sampling_disabled') liveTurnedOff();
      msg.model = 'local';
      streamLocal(
        chat,
        msg,
        '*' + liveErrorCopy(err && err.code) + ' This answer comes from Nova Local.*\n\n' + res.text,
      );
    }
  }
  function dbAnswer(text) {
    if (!DB)
      return {
        kind: 'db-error',
        text:
          typeof snapshotLoading !== 'undefined' && snapshotLoading
            ? 'The company database is still loading. Try again in a moment.'
            : 'The company database couldn’t be loaded' + (dbError ? ': ' + dbError : '.'),
      };
    const t = text.trim(),
      low = t.toLowerCase();
    let m;
    if ((m = t.match(/^\/sql\s+([\s\S]+)/i))) return sqlCommand(m[1]);
    if (/^\/sql\s*$/i.test(t))
      return {
        kind: 'db',
        text: 'Add a query after **/sql**, for example **/sql SELECT name, erp_system FROM companies LIMIT 5**.',
      };
    if (/^\/tables\b/i.test(t)) return tablesAnswer();
    if ((m = t.match(/^\/schema\s*(\w*)/i))) return schemaAnswer(m[1]);
    if (/^(select|with)\s/i.test(t)) return sqlCommand(t);
    if (/^(drop|truncate|alter|create)\b/.test(low))
      return {
        kind: 'db-denied',
        text:
          'Changing the database structure isn’t allowed from chat.' +
          (isAdmin()
            ? ' You can delete or update rows, for example “delete invoice INV-10005”.'
            : ' Your role has read-only access.'),
      };
    if (/^(delete|remove|erase|purge)\b/.test(low)) return deleteIntent(t, low);
    if (/^(mark|update|change|set)\b/.test(low)) return updateIntent(t, low);
    try {
      return readIntent(low);
    } catch (e) {
      return { kind: 'db-error', text: 'Database error: ' + e.message };
    }
  }
  function schemaText() {
    return TABLES.map(
      (t) =>
        t +
        '(' +
        dbq('PRAGMA table_info(' + t + ')')
          .rows.map((r) => r[1] + ' ' + r[2])
          .join(', ') +
        ')',
    ).join('\n');
  }
  function applyRes(msg, res) {
    msg.kind = res.kind;
    msg.excerpts = res.excerpts || [];
    msg.grounding = res.grounding || null;
    msg.followups = res.followups || [];
    msg.sql = res.sql || null;
    msg.pending = res.pending || null;
    msg.preview = res.preview || null;
    msg.table = res.table || null;
  }
  async function liveDb(chat, msg, text) {
    const ctl = new AbortController();
    if (ui.gen) ui.gen.ctl = ctl;
    try {
      const r = await caps.sample.json(
        'Translate the question into ONE SQLite query for this ERP database.\nSchema:\n' +
          schemaText() +
          "\nNotes: partners holds customers (partner_type = 'Customer') and vendors (partner_type = 'Vendor'); documents holds invoices (doc_type = 'Invoice') and bills (doc_type = 'Bill') linked by partner_id; payments link to documents by document_id; journal_entries link to chart_of_accounts by account_id; chart_of_accounts.account_type is one of Asset, Liability, Equity, Income or Expense, and account_subtype holds the detail (Bank, Accounts Receivable, Fixed Asset, Cost of Goods Sold …). Amounts are in each company’s currency (documents.currency gives the currency of each invoice or bill); multiply by fx_rates.usd_rate (join on currency) when comparing companies. Use SELECT with LIMIT 50 unless the user explicitly asks to delete, update or insert data. Return JSON {\"sql\": string or null, \"note\": one short sentence describing the result}. Return {\"sql\": null} if the question is not about this data.\nQuestion: " +
          text,
        { modelTier: liveTier(), cache: false, signal: ctl.signal },
      );
      if (msg.status === 'stopped') return;
      if (r && r.sql) {
        state.usage.liveCalls++;
        const res = sqlCommand(r.sql);
        if (r.note && res.kind === 'db') res.text = r.note + '\n' + res.text;
        const labels = stepsForResult(res);
        labels[1] = 'Writing SQL with Nova Live';
        setSteps(msg, labels, labels.length - 1);
        applyRes(msg, res);
        streamLocal(chat, msg, res.text);
        return;
      }
      setSteps(
        msg,
        ['Understanding the question', 'Not a data question · answering directly', 'Thinking with Nova Live'],
        2,
      );
      patchMsg(chat, msg);
      runLive(chat, msg, text);
      return;
    } catch (err) {
      if (msg.status === 'stopped') return;
      if (err && err.code === 'not_granted') {
        caps.sample = null;
        ui.model = 'local';
      }
      if (err && err.code === 'sampling_disabled') liveTurnedOff();
    }
    if (!ui.gen || ui.gen.msgId !== msg.id) return;
    msg.model = 'local';
    const ans = localAnswer(chat, text);
    const labels = stepsForResult(ans);
    setSteps(msg, labels, labels.length - 1);
    applyRes(msg, ans);
    msg.followups = ans.followups || [];
    streamLocal(chat, msg, ans.text);
  }
  function respond(chat, text) {
    const chatMode = !chat.agentId;
    const kbCmd = /^\/(summarize|map|health|checklist|docs|help|clear)\b/i.test(text);
    const wantsWeb = needsWeb(text);
    const webReady = wantsWeb && ui.model === 'live' && liveAllowed() && aiWeb;
    const liveOn = ui.model === 'live' && liveAllowed() && !text.startsWith('/');
    // Commands, raw SQL and data changes always run locally (changes need the admin confirmation card).
    const localFirst =
      /^(\/|(select|with)\s|(drop|truncate|alter|create|delete|remove|erase|purge|mark|update|change|set)\b)/i.test(
        text.trim(),
      );
    let res = null;
    if (chatMode && !kbCmd) {
      if (wantsWeb) res = webReady ? null : webHint();
      else res = insightAnswer(text) || (liveOn && DB && !localFirst ? null : dbAnswer(text));
    } else if (
      !chatMode &&
      (/^\/(sql|tables|schema)\b/i.test(text) ||
        /^(delete|remove|drop|truncate|update|mark)\b/i.test(text.trim()) ||
        /^select\s/i.test(text.trim()))
    )
      res = {
        kind: 'db-blocked',
        text:
          'The company database is only available in normal **Chat** mode. Start a new chat, choose **Chat** instead of **Agent**, and ask there. Agent chats answer only from ' +
          ((getAgent(chat.agentId) || {}).name || 'this agent') +
          '’s documents.',
      };
    // Nova Live answers everything it can; a computed briefing or worklist is written up by it too.
    const live = liveOn && (!res || !!res.insight);
    if (res && res.insight === 'briefing') {
      const c = res.counts;
      audit(
        'briefing_generated',
        'Operations briefing: ' +
          plural(c.receivables, 'overdue invoice') +
          ', ' +
          plural(c.payables, 'overdue bill') +
          ', ' +
          plural(c.lossMaking, 'loss-making company', 'loss-making companies') +
          (live ? ' (Nova Live)' : ' (Nova Local)'),
      );
    }
    const msg = {
      id: uid('m'),
      role: 'assistant',
      text: '',
      status: 'thinking',
      model: live ? 'live' : 'local',
      ts: now(),
      excerpts: [],
      feedback: null,
    };
    chat.messages.push(msg);
    chat.updatedAt = now();
    state.usage.questions++;
    ui.gen = { chatId: chat.id, msgId: msg.id, timer: null, ctl: null };
    if (res && live)
      setSteps(
        msg,
        [
          'Checking the company database',
          res.insight === 'briefing' ? 'Writing the briefing with Nova Live' : 'Summarising with Nova Live',
        ],
        1,
      );
    else if (res) {
      const labels = stepsForResult(res);
      setSteps(msg, labels, labels.length - 1);
    } else if (live && chatMode)
      setSteps(
        msg,
        ['Understanding the question', 'Writing SQL with Nova Live', 'Running the query', 'Writing the answer'],
        1,
      );
    else if (live) setSteps(msg, ['Searching the knowledge base', 'Thinking with Nova Live'], 1);
    save();
    render();
    if (res && live) {
      liveInsight(chat, msg, text, res);
      return;
    }
    if (res) {
      applyRes(msg, res);
      ui.gen.timer = setTimeout(() => streamLocal(chat, msg, res.text), 450);
      return;
    }
    if (live) {
      if (webReady) runWeb(chat, msg, text);
      else if (chatMode) liveDb(chat, msg, text);
      else runLive(chat, msg, text);
      return;
    }
    const ans = text.startsWith('/') ? runCommand(chat, text) : localAnswer(chat, text);
    if (!text.startsWith('/')) {
      const labels = stepsForResult(ans);
      setSteps(msg, labels, labels.length - 1);
    }
    applyRes(msg, ans);
    msg.followups = ans.followups || (ans.kind === 'tool' ? [] : buildFollowups(chat, getAgent(chat.agentId), null));
    ui.gen.timer = setTimeout(() => streamLocal(chat, msg, ans.text), 450);
  }
  /* =================== Nova interface: styles, steps, charts, canvas =================== */
  // var (not const): these are read by applySettings/topbar, which can run before this line.
  var NOVA_DEFAULTS = { style: 'aurora', charts: true, steps: true, palette: true, canvas: true, canvasWidth: 460 };
  var NOVA_STYLES = [
    ['aurora', 'Aurora glass', 'Animated aurora, frosted glass, glowing Nova orb'],
    ['neon', 'Minimal neon', 'Near-black HUD, thin neon lines, monospace details'],
    ['classic', 'Classic', 'The original Copilot look'],
  ];
  var NOVA_FEATURES = [
    ['charts', 'Auto charts', 'Chart data answers, with table toggle and CSV'],
    ['steps', 'Live reasoning steps', 'Show what Nova is doing, the SQL and Run again'],
    ['palette', 'Command palette & #mentions', 'Ctrl+K search for companies, #company in the message box'],
    ['canvas', 'Side canvas', 'Open results in a resizable panel to sort, filter and export'],
  ];
  // Returns the saved Nova settings object itself (filled with defaults), so callers can mutate it.
  function nova() {
    const s = state.settings.nova || (state.settings.nova = {});
    const defaults = NOVA_DEFAULTS || {};
    for (const k in defaults) if (!(k in s)) s[k] = defaults[k];
    return s;
  }
  function novaOn(feature) {
    return !!nova()[feature];
  }

  // Result rows kept on a message so charts and the canvas can use them (capped for storage).
  function resultTable(r) {
    if (!r || !r.cols || !r.cols.length || !r.rows || !r.rows.length) return null;
    return { cols: r.cols.slice(), rows: r.rows.slice(0, 500), total: r.rows.length };
  }

  // ---- Reasoning steps ----
  function setSteps(msg, labels, active) {
    msg.steps = labels.map((label, i) => ({ label, state: i < active ? 'done' : i === active ? 'active' : 'pending' }));
  }
  function finishSteps(msg) {
    if (msg.steps) msg.steps.forEach((s) => (s.state = 'done'));
    msg.elapsed = now() - (msg.ts || now());
  }
  function stepsForResult(res) {
    if (res && res.sql && res.table)
      return [
        'Understanding the question',
        'Writing SQL',
        'Running the query · ' + plural(res.table.total, 'row'),
        'Writing the answer',
      ];
    if (res && res.sql) return ['Understanding the question', 'Writing SQL', 'Running the query', 'Writing the answer'];
    if (res && /^db/.test(res.kind || ''))
      return ['Understanding the question', 'Checking the company database', 'Writing the answer'];
    return ['Searching the knowledge base', 'Ranking the best passages', 'Writing the answer'];
  }
  function stepsHtml(m) {
    if (!novaOn('steps') || !m.steps || !m.steps.length) return '';
    const st = m.status || 'done';
    const list =
      '<ol class="nova-steps" data-testid="nova-steps">' +
      m.steps
        .map(
          (s) =>
            '<li class="ns-' +
            s.state +
            '" data-testid="nova-step" data-state="' +
            s.state +
            '"><span class="ns-dot" aria-hidden="true">' +
            (s.state === 'done' ? icon('check', 'sm') : '') +
            '</span>' +
            esc(s.label) +
            '</li>',
        )
        .join('') +
      '</ol>';
    const sqlTools =
      m.sql && !m.pending
        ? '<pre class="sql" data-testid="answer-sql">' +
          esc(m.sql) +
          '</pre><div class="ns-tools">' +
          (/^\s*(select|with)\b/i.test(m.sql)
            ? '<button class="btn sm" data-action="nova-rerun" data-id="' +
              m.id +
              '" data-testid="btn-nova-rerun">' +
              icon('refresh', 'sm') +
              'Run again</button>'
            : '') +
          '<button class="btn sm" data-action="nova-copy-sql" data-id="' +
          m.id +
          '" data-testid="btn-nova-copy-sql">' +
          icon('copy', 'sm') +
          'Copy SQL</button></div>'
        : '';
    if (st === 'thinking' || st === 'streaming') return '<div class="nova-steps-live">' + list + '</div>';
    return (
      '<details class="nova-trace" data-testid="nova-trace"><summary>' +
      icon('spark', 'sm') +
      'How Nova answered · ' +
      plural(m.steps.length, 'step') +
      (m.elapsed ? ' · ' + (m.elapsed / 1000).toFixed(1) + 's' : '') +
      (m.ranAt ? ' · re-run ' + fmtAgo(m.ranAt) : '') +
      '</summary>' +
      list +
      sqlTools +
      '</details>'
    );
  }

  // ---- Live questions answered with web search ----
  var LIVE_RE =
    /\b(weather|whether today|forecast|temperature|rain(ing)?|humid(ity)?|news|headlines?|today|tonight|tomorrow|yesterday|right now|currently|current|latest|recent|live score|this week|this month|stocks?|share price|price of|exchange rate|scores?|match|election|trending|time in|what time|date today)\b/i;
  var ERP_RE =
    /\b(invoices?|bills?|vendors?|customers?|partners?|compan(y|ies)|revenue|net income|ebitda|budgets?|journal|ledger|accounts?|payments?|modules?|go-?live|migration|netsuite|zoho|tally|c\d{3}|inv-\d+|bill-\d+|cus-\d+|ven-\d+)\b/i;
  // A question about the outside world right now (weather, news, prices…), not about the ERP data.
  function needsWeb(text) {
    const t = String(text || '').trim();
    if (t.startsWith('/') || !LIVE_RE.test(t) || ERP_RE.test(t)) return false;
    try {
      if (DB && findCompany(t.toLowerCase())) return false; // e.g. "current status of Acme Manufacturing"
    } catch (e) {}
    return true;
  }
  function webHint() {
    const why = !caps.sample
      ? 'Nova Live isn’t set up on this server yet, so I can’t look up live information.'
      : !aiWeb
        ? 'The AI provider configured on this server doesn’t offer web search, so I can’t look up live information.'
        : 'Switch the model picker below to **Nova Live** and ask again. It searches the web for current facts.';
    return {
      kind: 'info',
      text: 'That needs live information from the internet (weather, news, prices and so on). ' + why,
    };
  }
  async function runWeb(chat, msg, q) {
    msg.kind = 'web';
    msg.excerpts = [];
    msg.grounding = null;
    setSteps(msg, ['Understanding the question', 'Searching the web', 'Reading the sources', 'Writing the answer'], 1);
    patchMsg(chat, msg);
    const hist = chat.messages
      .filter((m) => m.id !== msg.id && (m.role === 'user' || m.status === 'done'))
      .slice(-5, -1)
      .map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + clip(plain(m.text), 400))
      .join('\n');
    const prompt = [
      'The user’s current date and time: ' + new Date().toString() + '.',
      hist ? 'Conversation so far:\n' + hist : '',
      'Question: ' + q,
      'Search the web for up-to-date facts before answering. Keep it short: 1 to 4 sentences or a small table. If a location is needed and not given, use the most likely one from the conversation, or ask.',
    ]
      .filter(Boolean)
      .join('\n\n');
    const mark = (active) =>
      msg.steps.forEach((s, i) => (s.state = i < active ? 'done' : i === active ? 'active' : 'pending'));
    const ctl = new AbortController();
    if (ui.gen) ui.gen.ctl = ctl;
    try {
      const r = await caps.sample(prompt, {
        web: true,
        signal: ctl.signal,
        modelTier: liveTier(),
        cache: false,
        onTool: (t) => {
          if (msg.status === 'stopped') return;
          if (t.kind === 'search') {
            msg.steps[1].label = t.query ? 'Searching the web: “' + clip(t.query, 60) + '”' : 'Searching the web';
            mark(1);
          } else mark(2);
          patchMsg(chat, msg);
        },
        onText: ({ text }) => {
          if (msg.status === 'stopped') return;
          mark(3);
          msg.status = 'streaming';
          msg.text = text;
          patchMsg(chat, msg);
        },
      });
      if (msg.status === 'stopped') return;
      msg.text = r.text || 'I couldn’t find a reliable answer on the web.';
      msg.sources = r.sources || [];
      state.usage.liveCalls++;
      finishGen(chat, msg);
    } catch (err) {
      if (msg.status === 'stopped') return;
      if (err && err.text) msg.text = err.text;
      msg.status = 'error';
      msg.error = liveErrorCopy(err && err.code);
      ui.gen = null;
      save();
      if (chatVisible(chat)) render();
    }
  }
  function sourcesHtml(m) {
    if (!m.sources || !m.sources.length) return '';
    return (
      '<div class="web-sources" data-testid="answer-sources"><span class="ws-h">' +
      icon('globe', 'sm') +
      'Sources</span>' +
      m.sources
        .map((s) => {
          let host = '';
          try {
            host = new URL(s.url).hostname.replace(/^www\./, '');
          } catch (e) {}
          return (
            '<a class="ws-link" href="' +
            esc(s.url) +
            '" target="_blank" rel="noopener noreferrer" title="' +
            esc(s.title) +
            '" data-testid="answer-source">' +
            esc(host || s.title) +
            '</a>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  // ---- Charts ----
  function chartSpec(t) {
    if (!t || t.rows.length < 2 || t.rows.length > 60) return null;
    const isNum = (ci) =>
      t.rows.some((r) => typeof r[ci] === 'number') && t.rows.every((r) => r[ci] == null || typeof r[ci] === 'number');
    const idLike = (c) => /(^|_)(id|year|period|number|code)$/.test(c);
    const labelIdx = t.cols.findIndex((c, i) => !isNum(i) || idLike(c));
    if (labelIdx < 0) return null;
    const nums = t.cols.map((c, i) => i).filter((i) => i !== labelIdx && isNum(i) && !idLike(t.cols[i]));
    if (!nums.length) return null;
    const line = /date|period|month|year/.test(t.cols[labelIdx]) && t.rows.length > 3;
    return { labelIdx, nums, line };
  }
  function fmtShort(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e4) return (v / 1e3).toFixed(0) + 'K';
    return Number.isInteger(v) ? String(v) : v.toFixed(2);
  }
  function chartSvg(t, spec, col) {
    const rows = t.rows.slice(0, spec.line ? 60 : 30);
    const vals = rows.map((r) => (typeof r[col] === 'number' ? r[col] : 0));
    const labels = rows.map((r) => String(r[spec.labelIdx] == null ? '—' : r[spec.labelIdx]));
    const lo = Math.min(0, ...vals),
      hi = Math.max(0, ...vals),
      span = hi - lo || 1;
    const name = esc(t.cols[col].replace(/_/g, ' '));
    if (spec.line) {
      const W = 640,
        H = 230,
        L = 56,
        R = 16,
        T = 14,
        B = 34;
      const x = (i) => L + (i * (W - L - R)) / Math.max(1, rows.length - 1);
      const y = (v) => T + ((hi - v) * (H - T - B)) / span;
      const pts = vals.map((v, i) => x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ');
      const every = Math.ceil(rows.length / 8);
      return (
        '<svg class="nova-chart-svg" viewBox="0 0 ' +
        W +
        ' ' +
        H +
        '" role="img" aria-label="Line chart of ' +
        name +
        '">' +
        [0, 0.5, 1]
          .map((f) => {
            const v = lo + span * f;
            return (
              '<line class="nc-grid" x1="' +
              L +
              '" x2="' +
              (W - R) +
              '" y1="' +
              y(v) +
              '" y2="' +
              y(v) +
              '"/><text class="nc-axis" x="' +
              (L - 6) +
              '" y="' +
              (y(v) + 4) +
              '" text-anchor="end">' +
              fmtShort(v) +
              '</text>'
            );
          })
          .join('') +
        '<polyline class="nc-area" points="' +
        x(0) +
        ',' +
        y(lo) +
        ' ' +
        pts +
        ' ' +
        x(rows.length - 1) +
        ',' +
        y(lo) +
        '"/><polyline class="nc-line" points="' +
        pts +
        '"/>' +
        vals
          .map(
            (v, i) =>
              '<circle class="nc-dot" cx="' +
              x(i) +
              '" cy="' +
              y(v) +
              '" r="3.5"><title>' +
              esc(labels[i]) +
              ': ' +
              fmtCell(v) +
              '</title></circle>' +
              (i % every === 0
                ? '<text class="nc-axis" x="' +
                  x(i) +
                  '" y="' +
                  (H - 12) +
                  '" text-anchor="middle">' +
                  esc(clip(labels[i], 12)) +
                  '</text>'
                : ''),
          )
          .join('') +
        '</svg>'
      );
    }
    const W = 640,
      LW = 170,
      VW = 70,
      rowH = 26;
    const H = rows.length * rowH + 8;
    const sx = (v) => LW + ((v - lo) * (W - LW - VW)) / span;
    return (
      '<svg class="nova-chart-svg" viewBox="0 0 ' +
      W +
      ' ' +
      H +
      '" role="img" aria-label="Bar chart of ' +
      name +
      '"><defs><linearGradient id="nova-grad" x1="0" x2="1"><stop offset="0" class="ng-a"/><stop offset="1" class="ng-b"/></linearGradient></defs>' +
      rows
        .map((r, i) => {
          const v = vals[i],
            y = 4 + i * rowH,
            x0 = sx(Math.min(0, v)),
            w = Math.max(2, Math.abs(sx(v) - sx(0)));
          return (
            '<g class="nc-row" style="--i:' +
            i +
            '"><text class="nc-label" x="' +
            (LW - 8) +
            '" y="' +
            (y + 16) +
            '" text-anchor="end">' +
            esc(clip(labels[i], 24)) +
            '</text><rect class="nc-bar' +
            (v < 0 ? ' neg' : '') +
            '" x="' +
            x0 +
            '" y="' +
            (y + 3) +
            '" width="' +
            w +
            '" height="17" rx="4"><title>' +
            esc(labels[i]) +
            ': ' +
            fmtCell(v) +
            '</title></rect><text class="nc-value" x="' +
            (x0 + w + 6) +
            '" y="' +
            (y + 16) +
            '">' +
            fmtShort(v) +
            '</text></g>'
          );
        })
        .join('') +
      '</svg>'
    );
  }
  function chartHtml(m) {
    if (!novaOn('charts') || !m.table) return '';
    const spec = chartSpec(m.table);
    if (!spec) return '';
    const col = spec.nums.includes(m.chartCol) ? m.chartCol : spec.nums[0];
    const view = m.view || 'chart';
    return (
      '<div class="nova-viz" data-testid="nova-chart" data-view="' +
      view +
      '"><div class="nv-bar"><div class="seg" role="group" aria-label="Result view"><button type="button" data-action="nova-view" data-id="' +
      m.id +
      '" data-value="chart" aria-pressed="' +
      (view === 'chart') +
      '" data-testid="btn-view-chart">' +
      icon(spec.line ? 'line' : 'chart', 'sm') +
      'Chart</button><button type="button" data-action="nova-view" data-id="' +
      m.id +
      '" data-value="table" aria-pressed="' +
      (view === 'table') +
      '" data-testid="btn-view-table">' +
      icon('table', 'sm') +
      'Table</button></div>' +
      (spec.nums.length > 1 && view === 'chart'
        ? '<div class="nv-metrics">' +
          spec.nums
            .map(
              (ci) =>
                '<button type="button" class="chip sm" data-action="nova-metric" data-id="' +
                m.id +
                '" data-value="' +
                ci +
                '" aria-pressed="' +
                (ci === col) +
                '" data-testid="chart-metric">' +
                esc(m.table.cols[ci].replace(/_/g, ' ')) +
                '</button>',
            )
            .join('') +
          '</div>'
        : '') +
      '<span class="spacer"></span><button type="button" class="iconbtn sm" data-action="nova-csv" data-id="' +
      m.id +
      '" data-testid="btn-nova-csv" aria-label="Download CSV" title="Download CSV">' +
      icon('download') +
      '</button></div>' +
      (view === 'chart' ? '<div class="nv-chart">' + chartSvg(m.table, spec, col) + '</div>' : '') +
      '</div>'
    );
  }
  function csvOf(t) {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [t.cols.map(cell).join(',')].concat(t.rows.map((r) => r.map(cell).join(','))).join('\n');
  }
  function downloadCsv(t, name) {
    const blob = new Blob([csvOf(t)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (name || 'nova-result') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---- Side canvas ----
  function canvasMsg() {
    if (!ui.canvas || !novaOn('canvas') || route.name !== 'chat' || ui.canvas.chatId !== route.id) return null;
    const chat = getChat(ui.canvas.chatId);
    const m = chat && chat.messages.find((x) => x.id === ui.canvas.msgId);
    return m || null;
  }
  function openCanvas(chat, m) {
    ui.canvas = { chatId: chat.id, msgId: m.id, tab: m.table ? 'table' : 'answer', sort: -1, dir: 1, q: '' };
    render();
  }
  function canvasRows(m) {
    const c = ui.canvas,
      t = m.table;
    let rows = t.rows.slice();
    const q = (c.q || '').trim().toLowerCase();
    if (q)
      rows = rows.filter((r) =>
        r.some((v) =>
          String(v == null ? '' : v)
            .toLowerCase()
            .includes(q),
        ),
      );
    if (c.sort >= 0)
      rows.sort((a, b) => {
        const x = a[c.sort],
          y = b[c.sort];
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * c.dir;
      });
    return rows;
  }
  function canvasTableBody(m) {
    const rows = canvasRows(m);
    return (
      rows
        .map(
          (r) => '<tr data-testid="canvas-row">' + r.map((v) => '<td>' + esc(fmtCell(v)) + '</td>').join('') + '</tr>',
        )
        .join('') || '<tr><td colspan="' + m.table.cols.length + '" class="muted">No rows match.</td></tr>'
    );
  }
  function canvasHtml() {
    const m = canvasMsg();
    if (!m) return '';
    const c = ui.canvas;
    const tabs = (
      m.table
        ? [
            ['table', 'Table'],
            ['chart', 'Chart'],
          ]
        : []
    )
      .concat(m.sql ? [['sql', 'SQL']] : [])
      .concat([['answer', 'Answer']]);
    if (!tabs.some((t) => t[0] === c.tab)) c.tab = tabs[0][0];
    let body = '';
    if (c.tab === 'table') {
      const t = m.table;
      body =
        '<div class="cv-tools"><input class="inp sm grow" type="search" id="cv-q" placeholder="Filter rows" value="' +
        esc(c.q) +
        '" data-testid="canvas-filter" aria-label="Filter rows"><span class="count" data-testid="canvas-count">' +
        plural(canvasRows(m).length, 'row') +
        (t.total > t.rows.length ? ' (first ' + t.rows.length + ' of ' + t.total + ')' : '') +
        '</span></div><div class="cv-table-wrap"><table class="tbl dense cv-table" data-testid="canvas-table"><thead><tr>' +
        t.cols
          .map(
            (col, i) =>
              '<th><button type="button" data-action="cv-sort" data-value="' +
              i +
              '" data-testid="canvas-sort">' +
              esc(col.replace(/_/g, ' ')) +
              (c.sort === i ? (c.dir > 0 ? ' ▲' : ' ▼') : '') +
              '</button></th>',
          )
          .join('') +
        '</tr></thead><tbody id="cv-tbody">' +
        canvasTableBody(m) +
        '</tbody></table></div>';
    } else if (c.tab === 'chart') {
      const spec = chartSpec(m.table);
      body = spec
        ? '<div class="nv-chart">' +
          chartSvg(m.table, spec, spec.nums.includes(m.chartCol) ? m.chartCol : spec.nums[0]) +
          '</div>'
        : '<p class="muted">This result has no numeric column to chart.</p>';
    } else if (c.tab === 'sql') body = '<pre class="sql" data-testid="canvas-sql">' + esc(m.sql) + '</pre>';
    else body = '<div class="md">' + md(m.text) + '</div>';
    return (
      '<aside class="canvas" style="width:' +
      nova().canvasWidth +
      'px" data-testid="nova-canvas" aria-label="Canvas"><div class="cv-resize" data-testid="canvas-resize" title="Drag to resize"></div><div class="cv-head"><strong>' +
      icon('panel', 'sm') +
      'Canvas</strong><div class="seg" role="group" aria-label="Canvas view">' +
      tabs
        .map(
          (t) =>
            '<button type="button" data-action="cv-tab" data-value="' +
            t[0] +
            '" aria-pressed="' +
            (c.tab === t[0]) +
            '" data-testid="canvas-tab-' +
            t[0] +
            '">' +
            t[1] +
            '</button>',
        )
        .join('') +
      '</div><span class="spacer"></span>' +
      (m.table
        ? '<button type="button" class="iconbtn sm" data-action="nova-csv" data-id="' +
          m.id +
          '" aria-label="Download CSV" title="Download CSV" data-testid="canvas-csv">' +
          icon('download') +
          '</button>'
        : '') +
      '<button type="button" class="iconbtn sm" data-action="cv-close" aria-label="Close canvas" data-testid="btn-canvas-close">' +
      icon('x') +
      '</button></div><div class="cv-body">' +
      body +
      '</div></aside>'
    );
  }
  function refreshCanvasBody() {
    const m = canvasMsg();
    const tb = $('#cv-tbody');
    if (!m || !tb || !m.table) return;
    tb.innerHTML = canvasTableBody(m);
    const n = $('[data-testid="canvas-count"]');
    if (n) n.textContent = plural(canvasRows(m).length, 'row');
  }
  document.addEventListener('input', (e) => {
    if (e.target.id === 'cv-q' && ui.canvas) {
      ui.canvas.q = e.target.value;
      refreshCanvasBody();
    }
  });
  // Drag the canvas's left edge to resize it.
  document.addEventListener('mousedown', (e) => {
    if (!e.target.classList || !e.target.classList.contains('cv-resize')) return;
    e.preventDefault();
    const aside = e.target.parentElement;
    const startX = e.clientX,
      startW = aside.offsetWidth;
    const move = (ev) => {
      aside.style.width = Math.min(Math.max(320, startW + (startX - ev.clientX)), innerWidth * 0.7) + 'px';
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      nova().canvasWidth = aside.offsetWidth;
      save();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });

  // ---- Nova settings popover and actions ----
  function novaPopHtml() {
    const n = nova();
    return (
      '<div class="pop-h">Interface style</div>' +
      NOVA_STYLES.map((s) =>
        popItem('nova-style', s[0], s[1], { tid: 'nova-style-' + s[0], sub: s[2], checked: n.style === s[0] }),
      ).join('') +
      '<div class="pop-sep"></div><div class="pop-h">Features</div>' +
      NOVA_FEATURES.map((f) =>
        popItem('nova-toggle', f[0], f[1], { tid: 'nova-feature-' + f[0], sub: f[2], checked: !!n[f[0]] }),
      ).join('')
    );
  }
  function novaAction(a, el) {
    const val = el.dataset.value,
      id = el.dataset.id;
    const found = id ? findMsg(id) : null;
    switch (a) {
      case 'nova-style':
        nova().style = val;
        save();
        render();
        renderNovaPop();
        return true;
      case 'nova-toggle':
        nova()[val] = !nova()[val];
        if (val === 'canvas' && !nova().canvas) ui.canvas = null;
        save();
        render();
        renderNovaPop();
        return true;
      case 'nova-view':
        if (found) {
          found.msg.view = val;
          save();
          patchMsg(found.chat, found.msg);
        }
        return true;
      case 'nova-metric':
        if (found) {
          found.msg.chartCol = +val;
          save();
          patchMsg(found.chat, found.msg);
          if (canvasMsg() === found.msg) render();
        }
        return true;
      case 'nova-csv':
        if (found && found.msg.table) {
          downloadCsv(found.msg.table, 'nova-' + (found.chat.title || 'result').replace(/[^\w-]+/g, '-').slice(0, 40));
          toast('CSV downloaded');
        }
        return true;
      case 'nova-copy-sql':
        if (found && found.msg.sql)
          navigator.clipboard
            .writeText(found.msg.sql)
            .then(() => toast('SQL copied'))
            .catch(() => toast('Couldn’t copy. Select the SQL and copy it manually.', 'error'));
        return true;
      case 'nova-rerun':
        if (found && found.msg.sql && DB) {
          const res = sqlCommand(found.msg.sql);
          if (res.kind === 'db') {
            found.msg.table = res.table || null;
            found.msg.ranAt = now();
            save();
            patchMsg(found.chat, found.msg);
            if (canvasMsg() === found.msg) render();
            toast('Query re-run on the latest data: ' + plural(res.table ? res.table.total : 0, 'row'));
          } else toast(res.text, 'error');
        }
        return true;
      case 'nova-canvas':
        if (found) openCanvas(found.chat, found.msg);
        return true;
      case 'cv-tab':
        if (ui.canvas) {
          ui.canvas.tab = val;
          render();
        }
        return true;
      case 'cv-sort':
        if (ui.canvas) {
          const ci = +val;
          ui.canvas.dir = ui.canvas.sort === ci ? -ui.canvas.dir : 1;
          ui.canvas.sort = ci;
          render();
        }
        return true;
      case 'cv-close':
        ui.canvas = null;
        render();
        return true;
    }
    return false;
  }
  function renderNovaPop() {
    if (ui.pop && ui.pop.kind === 'nova') renderPop();
  }
  // Runs before the main click handler so Nova actions don't fall through to it.
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest && e.target.closest('[data-action]');
      if (!el || !/^(nova-|cv-)/.test(el.dataset.action || '')) return;
      if (el.dataset.action === 'nova-style' || el.dataset.action === 'nova-toggle') e.stopPropagation();
      if (novaAction(el.dataset.action, el)) e.preventDefault();
    },
    true,
  );

  function writeCard(m) {
    const p = m.pending;
    if (!p) return '';
    return (
      '<div class="write-card" data-testid="write-confirm" data-state="' +
      p.status +
      '"><div class="wc-head">' +
      icon('shield', 'sm') +
      '<b>' +
      (p.verb === 'delete' ? 'Confirm deletion' : 'Confirm change') +
      '</b><span class="pill role-admin">Admin</span></div>' +
      '<pre class="sql" data-testid="write-sql">' +
      esc(fillSql(p.sql, p.params)) +
      '</pre>' +
      (m.preview ? '<div class="md">' + md(m.preview) + '</div>' : '') +
      (p.related && p.related.length
        ? '<p class="card-sub" data-testid="write-related">Related rows that will also be removed: ' +
          p.related.map((r) => r[0] + ' (' + r[1] + ')').join(', ') +
          '</p>'
        : '') +
      (p.status === 'pending' && isAdmin()
        ? '<div class="row-end"><button class="btn" data-action="cancel-write" data-id="' +
          m.id +
          '" data-testid="btn-cancel-write">Cancel</button><button class="btn danger" data-action="confirm-write" data-id="' +
          m.id +
          '" data-testid="btn-confirm-write">' +
          (p.verb === 'delete' ? 'Delete ' + plural(p.count, 'row') : 'Apply change') +
          '</button></div>'
        : '') +
      (p.status === 'done'
        ? '<p class="note" data-testid="write-done">' +
          icon('check', 'sm') +
          (p.verb === 'delete' ? 'Deleted ' : 'Updated ') +
          plural(p.changed, 'row') +
          ' in ' +
          p.table +
          (p.related && p.related.length && p.verb === 'delete' ? ', plus related rows' : '') +
          '.</p>'
        : '') +
      (p.status === 'saving' ? '<p class="note" data-testid="write-saving">Saving to the database…</p>' : '') +
      (p.status === 'cancelled'
        ? '<p class="note" data-testid="write-cancelled">Cancelled. No data was changed.</p>'
        : '') +
      (p.status === 'error' ? '<p class="note err" data-testid="write-error">' + esc(p.error) + '</p>' : '') +
      '</div>'
    );
  }
  function msgHtml(chat, m, i) {
    const isLast = i === chat.messages.length - 1;
    const busy = !!ui.gen;
    if (m.role === 'user') {
      if (ui.editing === m.id)
        return (
          '<div class="msg user editing" data-testid="message-user" data-message-id="' +
          m.id +
          '"><form class="edit-box" data-form="edit-msg" data-id="' +
          m.id +
          '" novalidate><label for="edit-input" class="visually-hidden">Edit message</label><textarea id="edit-input" name="text" maxlength="' +
          MAX_MSG +
          '" data-testid="input-edit-message">' +
          esc(m.text) +
          '</textarea><div class="err" data-testid="error-edit-message"></div><div class="row-end"><button type="button" class="btn sm" data-action="cancel-edit" data-testid="btn-cancel-edit">Cancel</button><button type="submit" class="btn primary sm" data-testid="btn-save-edit">Save and resend</button></div></form></div>'
        );
      return (
        '<div class="msg user" data-testid="message-user" data-message-id="' +
        m.id +
        '"><div class="bubble" data-testid="user-text">' +
        esc(m.text) +
        '</div><div class="msg-actions hover-only"><button class="iconbtn sm" data-action="copy-msg" data-id="' +
        m.id +
        '" data-testid="btn-copy-user" aria-label="Copy message">' +
        icon('copy') +
        '</button>' +
        (busy
          ? ''
          : '<button class="iconbtn sm" data-action="edit-msg" data-id="' +
            m.id +
            '" data-testid="btn-edit-message" aria-label="Edit message">' +
            icon('edit') +
            '</button>') +
        '</div></div>'
      );
    }
    const agent = getAgent(chat.agentId);
    const showCite = state.settings.showCitations && (!agent || agent.citations !== false);
    const st = m.status || 'done';
    const isDb = /^db/.test(m.kind || '');
    let h =
      '<div class="msg bot" data-testid="message-assistant" data-message-id="' +
      m.id +
      '" data-status="' +
      st +
      '" data-answer-kind="' +
      esc(m.kind || '') +
      '"><div class="bot-mark">' +
      (agent ? avatar(agent, 'sm') : logoSvg()) +
      '</div><div class="msg-body"><div class="msg-meta"><span data-testid="message-author">' +
      esc(agent ? agent.name : 'Copilot Chat') +
      '</span><span class="model-tag' +
      (m.model === 'live' ? ' live' : '') +
      '" data-testid="message-model">' +
      (m.model === 'live' ? 'LIVE' : 'LOCAL') +
      '</span>' +
      (isDb ? '<span class="model-tag db" data-testid="message-source-db">DATABASE</span>' : '') +
      (m.kind === 'web' ? '<span class="model-tag web" data-testid="message-source-web">WEB</span>' : '') +
      '</div>';
    const traced = novaOn('steps') && m.steps && m.steps.length;
    const chart = st === 'done' ? chartHtml(m) : '';
    if (st === 'thinking')
      h += traced
        ? '<div class="thinking-wrap" data-testid="thinking-indicator">' + stepsHtml(m) + '</div>'
        : '<div class="thinking" data-testid="thinking-indicator">' +
          (m.model === 'live'
            ? 'Thinking with Nova Live…'
            : chat.agentId
              ? 'Searching the knowledge base…'
              : 'Querying the company database…') +
          '</div>';
    if (st === 'streaming' && traced) h += stepsHtml(m);
    if (m.text || st === 'streaming')
      h +=
        '<div class="md' +
        (chart && (m.view || 'chart') === 'chart' ? ' hide-table' : '') +
        '" data-testid="answer-text">' +
        md(m.text) +
        (st === 'streaming' ? '<span class="caret" aria-hidden="true"></span>' : '') +
        '</div>';
    h += chart;
    if (st === 'done') h += sourcesHtml(m);
    if (st === 'done' && m.pending) h += writeCard(m);
    if (st === 'done' && traced) h += stepsHtml(m);
    else if (st === 'done' && m.sql && !m.pending)
      h +=
        '<details class="sqlbox" data-testid="sql-details"><summary>View SQL</summary><pre class="sql" data-testid="answer-sql">' +
        esc(m.sql) +
        '</pre></details>';
    if (st === 'done' && showCite && m.excerpts && m.excerpts.length)
      h +=
        '<div class="excerpts" data-testid="answer-excerpts">' +
        m.excerpts
          .map(
            (x) =>
              '<button class="excerpt" data-action="open-source" data-id="' +
              x.docId +
              '" data-value="' +
              x.ci +
              '" data-testid="answer-excerpt"><span class="ex-text">' +
              esc(clip(x.text, 320)) +
              '</span><span class="ex-src" data-testid="excerpt-source">' +
              icon('file', 'sm') +
              esc(x.doc) +
              (x.client ? ' · ' + esc(x.client) : '') +
              '</span></button>',
          )
          .join('') +
        '</div>';
    if (st === 'done' && m.grounding && state.settings.showGrounding)
      h +=
        '<div class="grounding" data-testid="grounding-meter" data-level="' +
        m.grounding.level +
        '"><span class="gbar"><i style="width:' +
        m.grounding.pct +
        '%"></i></span><span>Grounding: <strong data-testid="grounding-level">' +
        m.grounding.level +
        '</strong> · ' +
        plural(m.grounding.passages, 'passage') +
        ' from ' +
        plural(m.grounding.docs, 'document') +
        '</span></div>';
    if (st === 'stopped')
      h += '<div class="note" data-testid="stopped-note">' + icon('stop', 'sm') + 'Response stopped</div>';
    if (st === 'error')
      h +=
        '<div class="note err" data-testid="error-note">' +
        icon('info', 'sm') +
        '<span>' +
        esc(m.error || 'Something went wrong.') +
        '</span><button class="btn sm" data-action="retry" data-id="' +
        m.id +
        '" data-testid="btn-retry">Retry</button></div>';
    if (st === 'done' || st === 'stopped') {
      h +=
        '<div class="msg-actions" data-testid="message-actions"><button class="iconbtn sm" data-action="copy-msg" data-id="' +
        m.id +
        '" data-testid="btn-copy" aria-label="Copy answer" title="Copy">' +
        icon('copy') +
        '</button>' +
        (novaOn('canvas') && (m.table || (m.text || '').length > 600)
          ? '<button class="iconbtn sm" data-action="nova-canvas" data-id="' +
            m.id +
            '" data-testid="btn-open-canvas" aria-label="Open in canvas" title="Open in canvas">' +
            icon('panel') +
            '</button>'
          : '') +
        (isLast && !busy && !m.pending
          ? '<button class="iconbtn sm" data-action="regenerate" data-id="' +
            m.id +
            '" data-testid="btn-regenerate" aria-label="Regenerate answer" title="Regenerate">' +
            icon('refresh') +
            '</button>'
          : '') +
        (caps.tts && m.text
          ? '<button class="iconbtn sm" data-action="speak" data-id="' +
            m.id +
            '" data-testid="btn-read-aloud" aria-pressed="' +
            (ui.speaking === m.id) +
            '" aria-label="' +
            (ui.speaking === m.id ? 'Stop reading' : 'Read aloud') +
            '">' +
            icon(ui.speaking === m.id ? 'stop' : 'speaker') +
            '</button>'
          : '') +
        '<button class="iconbtn sm" data-action="feedback-up" data-id="' +
        m.id +
        '" aria-pressed="' +
        (m.feedback === 'up') +
        '" data-testid="btn-thumbs-up" aria-label="Helpful">' +
        icon('thumb') +
        '</button><button class="iconbtn sm" data-action="feedback-down" data-id="' +
        m.id +
        '" aria-pressed="' +
        (m.feedback === 'down') +
        '" data-testid="btn-thumbs-down" aria-label="Not helpful">' +
        icon('thumb', 'flip') +
        '</button>' +
        (m.feedback === 'down' && m.feedbackReason
          ? '<span class="fb-note" data-testid="feedback-reason">' + esc(m.feedbackReason) + '</span>'
          : '') +
        '</div>';
      if (isLast && st === 'done' && m.followups && m.followups.length && (!agent || agent.followups !== false))
        h +=
          '<div class="followups" data-testid="followups">' +
          m.followups
            .map(
              (f) =>
                '<button class="chip" data-action="send-text" data-value="' +
                esc(f.text) +
                '" data-testid="followup-chip">' +
                esc(f.label) +
                '</button>',
            )
            .join('') +
          '</div>';
    }
    return h + '</div></div>';
  }
  // The agent was deleted somewhere else (another tab or another admin): say so and refresh the view.
  function agentNoLongerExists() {
    closeModal();
    toast('This agent no longer exists. It was deleted elsewhere.', 'error');
    const h = location.hash.slice(1);
    if (route.name === 'agent' || (route.name === 'chat' && !getChat(route.id))) go(isAdmin() && h.indexOf('admin') === 0 ? h : 'agents');
    else render();
  }
  function deleteAgent(id) {
    syncFromStorage();
    const a = getAgent(id);
    if (!a) {
      agentNoLongerExists();
      return;
    }
    if (!canDeleteAgent(a)) {
      toast('Only an admin or the agent’s owner can delete it.', 'error');
      return;
    }
    const dc = agentDocs(id).length,
      cc = state.chats.filter((c) => c.agentId === id).length;
    confirmBox(
      'Delete agent?',
      '“' +
        a.name +
        '” and its ' +
        plural(dc, 'document') +
        ', ' +
        plural(cc, 'chat') +
        ' and schedules will be deleted. This can’t be undone.',
      'Delete agent',
      true,
      () => {
        // It may have been deleted elsewhere while this box was open.
        syncFromStorage();
        if (!getAgent(id)) {
          agentNoLongerExists();
          return;
        }
        // Check the session with the server first: an expired session goes to sign-in and deletes nothing.
        if (ui.deletingAgent) return;
        ui.deletingAgent = true;
        verifySession('The agent wasn’t deleted.').then((ok) => {
          ui.deletingAgent = false;
          if (!ok) return;
          syncFromStorage();
          if (!getAgent(id)) {
            agentNoLongerExists();
            return;
          }
          removeAgent(id, a);
        });
      },
    );
  }
  function removeAgent(id, a) {
        if (ui.gen) {
          const gc = getChat(ui.gen.chatId);
          if (gc && gc.agentId === id) stopGen();
        }
        state.agents = state.agents.filter((x) => x.id !== id);
        state.docs = state.docs.filter((d) => d.agentId !== id);
        state.chats = state.chats.filter((c) => c.agentId !== id);
        state.schedules = state.schedules.filter((s) => s.agentId !== id);
        audit('agent_deleted', a.name);
        resetUiRefs();
        save();
        const h = location.hash.slice(1);
        if (h.indexOf('agent-' + id) === 0 || (route.name === 'chat' && !getChat(route.id)))
          go(isAdmin() && h.indexOf('admin') === 0 ? h : 'agents');
        else render();
        toast('Agent deleted');
  }
  // Asks the server whether the session is still valid. On 401/403 the user is sent to sign-in;
  // if the server can't be reached, `failMsg` explains that nothing was done. Resolves true when valid.
  function verifySession(failMsg) {
    if (!session || !session.token) return Promise.resolve(false);
    return api('/api/auth/me')
      .then(() => true)
      .catch((err) => {
        if (err && (err.status === 401 || err.status === 403)) {
          if (session) sessionExpired();
        } else toast('Can’t reach the server. ' + (failMsg || '') + ' Try again.', 'error');
        return false;
      });
  }

  // The admin can change user permissions at any time. They are checked again when the user moves
  // around the app or comes back to the tab, so that, for example, a user on Nova Live is switched to
  // Nova Local as soon as the admin turns Live AI off, without signing in again.
  let policyCheck = null;
  function refreshPolicy() {
    if (!session || !session.token || !dbReady || policyCheck || isAdmin()) return;
    policyCheck = api('/api/auth/me')
      .then(async (r) => {
        if (!r || !r.policy || !session || isAdmin()) return;
        const liveBefore = state.policy.allowLive;
        const before = JSON.stringify(state.policy);
        state.policy = Object.assign({}, state.policy, r.policy);
        if (JSON.stringify(state.policy) === before) return;
        const wasLive = ui.model === 'live';
        // Whether Nova Live is available comes from the server and depends on this setting: ask again.
        if (state.policy.allowLive !== liveBefore) await loadServerAi();
        if (!session) return;
        if (!state.policy.allowLive && ui.model === 'live') ui.model = 'local';
        save();
        render();
        if (wasLive && ui.model !== 'live') toast('Your admin turned off Nova Live AI. Answers now use Nova Local.');
      })
      .catch(() => {})
      .then(() => {
        policyCheck = null;
      });
  }
  function liveTurnedOff() {
    state.policy.allowLive = false;
    save();
    if (isAdmin() || ui.model !== 'live') return;
    ui.model = 'local';
    render();
    toast('Your admin turned off Nova Live AI. Answers now use Nova Local.');
  }
  // Back / Forward (or reopening the same page) closes an open menu, like moving to another page does.
  window.addEventListener('popstate', closePop);
  window.addEventListener('popstate', refreshPolicy);
  window.addEventListener('hashchange', refreshPolicy);
  window.addEventListener('focus', refreshPolicy);

  /* =================== Routing and rendering =================== */
  function parseRoute() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!session || !me()) {
      if (h !== 'login') history.replaceState(null, '', '#login');
      return { name: 'login' };
    }
    if (h === '' || h === 'login') {
      const d = isAdmin() ? 'admin' : 'new';
      history.replaceState(null, '', '#' + d);
      return d === 'admin' ? { name: 'admin', tab: 'dashboard' } : { name: 'new' };
    }
    if (h === 'new') return { name: 'new' };
    let m;
    if ((m = h.match(/^admin(?:-(users|agents|database|audit|settings))?$/)))
      return isAdmin() ? { name: 'admin', tab: m[1] || 'dashboard' } : { name: 'denied' };
    if ((m = h.match(/^chat-([a-z0-9]+)$/))) {
      const c = getChat(m[1]);
      if (c && c.ownerId !== session.userId) return { name: 'denied' };
      return { name: 'chat', id: m[1] };
    }
    if (h === 'agents') return { name: 'agents' };
    if (h === 'create-agent') return canCreateAgent() ? { name: 'builder' } : { name: 'denied' };
    if ((m = h.match(/^agent-([a-z0-9]+)(?:-(knowledge|config|analytics))?$/)))
      return { name: 'agent', id: m[1], tab: m[2] || 'overview' };
    if (h === 'knowledge') return { name: 'knowledge' };
    if ((m = h.match(/^tools(?:-(health|checklist|summarize))?$/))) return { name: 'tools', tab: m[1] || 'mapper' };
    if (h === 'prompts' || h === 'scheduled' || h === 'customize') return { name: h };
    return { name: 'notfound' };
  }
  function mainHtml() {
    const r = route;
    switch (r.name) {
      case 'new':
        return viewHome();
      case 'chat':
        return viewChat(r.id);
      case 'agents':
        return viewAgents();
      case 'builder':
        return viewBuilder();
      case 'agent':
        return viewAgent(r);
      case 'knowledge':
        return viewKnowledge();
      case 'tools':
        return viewTools(r.tab);
      case 'prompts':
        return viewPrompts();
      case 'scheduled':
        return viewScheduled();
      case 'customize':
        return viewCustomize();
      case 'denied':
        return (
          topbar('') +
          '<div class="page"><div class="page-inner"><div class="empty" data-testid="page-access-denied"><h2 data-testid="page-title">You don’t have access to this page</h2><p>Your role (' +
          (isAdmin() ? 'Admin' : 'User') +
          ') can’t open it. Ask an admin if you need access.</p><a class="btn primary" href="#new" data-testid="btn-go-home">Go to chat</a></div></div></div>'
        );
      default:
        return viewNotFound('Page not found', 'The link may be broken or the item was deleted.');
    }
  }
  function render() {
    applySettings();
    const ae = document.activeElement;
    const focusId = ae && ae.id && ae.matches('input,textarea,select') ? ae.id : null;
    const selS = focusId && ae.selectionStart != null ? ae.selectionStart : null;
    const threadEl = $('#thread');
    const keepScroll = threadEl && !ui.stick ? threadEl.scrollTop : null;
    const pg = document.querySelector('.page,.home,.adm-main');
    const pgScroll = pg ? pg.scrollTop : 0;
    const same = ui.lastHash === location.hash;
    if (!dbReady) {
      appEl.className = 'login-mode';
      appEl.innerHTML =
        '<div class="boot" data-testid="app-loading">' +
        logoSvg('logo-draw') +
        '<p>Loading the company database…</p></div>';
      return;
    }
    if (bootError && session) {
      // The server couldn't be reached at start-up. Stay signed in and offer to try again.
      appEl.className = 'login-mode';
      appEl.innerHTML =
        '<div class="boot" data-testid="app-offline" role="alert">' +
        logoSvg('') +
        '<p><b>Can’t reach the server.</b> ' +
        esc(bootError) +
        ' You’re still signed in.</p><button class="btn primary" type="button" data-testid="btn-retry-connect">Try again</button></div>';
      document.title = 'Can’t reach the server · ERP Consultant Copilot';
      return;
    }
    // Opening another page: pick up agents, documents and chats changed in another tab first.
    if (!same && session) syncFromStorage();
    route = parseRoute();
    if (!session || !me()) {
      appEl.className = 'login-mode';
      appEl.innerHTML = viewLogin();
      document.title = 'Sign in · ERP Consultant Copilot';
    } else if (route.name === 'admin') {
      appEl.className = 'admin-mode';
      appEl.innerHTML = viewAdmin(route);
      document.title = 'Admin · ERP Consultant Copilot';
    } else {
      appEl.className = (state.settings.sidebarCollapsed ? 'collapsed ' : '') + (ui.sideOpen ? 'side-open' : '');
      appEl.innerHTML =
        sidebarHtml() +
        '<div class="scrim" data-action="close-side"></div><main class="main" id="main" data-testid="main" data-route="' +
        route.name +
        '">' +
        (route.name === 'chat' || route.name === 'new' ? '<div class="nova-bg" aria-hidden="true"></div>' : '') +
        mainHtml() +
        '</main>';
      document.title = pageTitle() + ' · ERP Consultant Copilot';
      const t = $('#thread');
      if (t) {
        if (keepScroll != null) t.scrollTop = keepScroll;
        else t.scrollTop = t.scrollHeight;
      }
      const ta = $('#composer-input');
      if (ta) autosize(ta);
    }
    if (same) {
      const np = document.querySelector('.page,.home,.adm-main');
      if (np) np.scrollTop = pgScroll;
    }
    ui.lastHash = location.hash;
    renderOverlays();
    restoreFocus(focusId, selS);
  }
  function renderModal() {
    const root = $('#modal-root');
    if (ui.palette) {
      root.innerHTML =
        '<div class="overlay top" data-overlay="1"><div class="modal palette" role="dialog" aria-modal="true" aria-label="Search" data-testid="command-palette"><input id="palette-input" placeholder="Search chats, agents, documents and commands" value="' +
        esc(ui.palette.q) +
        '" data-testid="palette-input" autocomplete="off" aria-label="Search"><div class="pal-list" id="pal-list" role="listbox" data-testid="palette-results">' +
        paletteList() +
        '</div><div class="pal-foot"><span><span class="kbd">↑</span> <span class="kbd">↓</span> move</span><span><span class="kbd">Enter</span> open</span><span><span class="kbd">Esc</span> close</span></div></div></div>';
      const inp = $('#palette-input');
      if (document.activeElement !== inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
      return;
    }
    const m = ui.modal;
    if (!m) {
      const wasOpen = !!root.firstChild;
      root.innerHTML = '';
      if (wasOpen) restoreModalOpener();
      return;
    }
    root.innerHTML =
      '<div class="overlay" data-overlay="1"><div class="modal' +
      (m.type === 'doc' ? ' wide' : '') +
      '" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-testid="modal-' +
      m.type +
      '">' +
      (m.type.indexOf('x-') === 0 ? modalX(m) : modalHtml(m)) +
      '</div></div>';
    const f =
      root.querySelector('.inp.invalid') ||
      root.querySelector('input:not([type=radio]):not([type=checkbox]),textarea') ||
      root.querySelector('.modal-foot .btn.primary,.modal-foot .btn.danger');
    if (f && !m.noFocus) f.focus();
    if (m.type === 'doc' && m.hl != null) {
      const p = document.getElementById('passage-' + m.hl);
      if (p) p.scrollIntoView({ block: 'center' });
    }
  }

  /* =================== Sign in =================== */
  function authArt() {
    const cards = [
      [40, 40, 150, 190, -4, '#e9e4d8'],
      [210, 30, 130, 150, 3, '#f3efe6'],
      [360, 50, 190, 120, -2, '#e4e9e4'],
      [30, 260, 120, 140, 5, '#f2d6d6'],
      [170, 210, 170, 210, -3, '#eef0f3'],
      [360, 200, 200, 170, 2, '#f6f2e2'],
      [60, 430, 170, 150, -5, '#f5e6a8'],
      [250, 450, 150, 190, 4, '#e9e4d8'],
      [420, 400, 150, 200, -2, '#eef0f3'],
      [30, 610, 200, 130, 2, '#e4e9e4'],
      [300, 660, 180, 110, -3, '#f3efe6'],
    ];
    let s =
      '<svg viewBox="0 0 600 780" preserveAspectRatio="xMidYMid slice" width="100%" height="100%"><defs><linearGradient id="artbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16232a"/><stop offset="1" stop-color="#261d38"/></linearGradient><radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#3ee6c4" stop-opacity=".55"/><stop offset="1" stop-color="#3ee6c4" stop-opacity="0"/></radialGradient></defs><rect width="600" height="780" fill="url(#artbg)"/>';
    cards.forEach((c, i) => {
      s +=
        '<g transform="translate(' +
        c[0] +
        ' ' +
        c[1] +
        ') rotate(' +
        c[4] +
        ')" opacity=".9"><rect width="' +
        c[2] +
        '" height="' +
        c[3] +
        '" rx="4" fill="' +
        c[5] +
        '"/>';
      for (let y = 16; y < c[3] - 12; y += 12)
        s +=
          '<rect x="12" y="' +
          y +
          '" width="' +
          (c[2] - 24) * (0.45 + ((i * 7 + y) % 5) / 10) +
          '" height="3" rx="1.5" fill="#8a8f98" opacity=".5"/>';
      if (i % 3 === 1)
        s +=
          '<polyline points="14,' +
          (c[3] - 20) +
          ' ' +
          c[2] * 0.3 +
          ',' +
          (c[3] - 45) +
          ' ' +
          c[2] * 0.5 +
          ',' +
          (c[3] - 35) +
          ' ' +
          c[2] * 0.75 +
          ',' +
          (c[3] - 70) +
          ' ' +
          (c[2] - 14) +
          ',' +
          (c[3] - 60) +
          '" fill="none" stroke="#0a947d" stroke-width="3"/>';
      if (i % 4 === 2)
        s +=
          '<rect x="12" y="' + (c[3] - 30) + '" width="' + (c[2] - 24) + '" height="14" fill="#3ee6c4" opacity=".35"/>';
      s += '</g>';
    });
    s +=
      '<circle cx="300" cy="390" r="190" fill="url(#glow)"/><g transform="translate(240 330) scale(3)"><path d="M20 3l14.7 8.5v17L20 37 5.3 28.5v-17z" fill="#0c0e11" stroke="#3ee6c4" stroke-width="2"/><path d="M20 10.5v5M28.2 24.8l-4.3-2.5M11.8 24.8l4.3-2.5" stroke="#8b7cff" stroke-width="2" stroke-linecap="round"/><circle cx="20" cy="20" r="4.6" fill="#3ee6c4"/></g>';
    [
      ['GL 10100 reconciled', 70, 170],
      ['INV-10005 · Overdue', 360, 300],
      ['FX USD/INR 0.012', 90, 560],
      ['30 companies synced', 350, 620],
    ].forEach((t, i) => {
      s +=
        '<g class="float f' +
        i +
        '"><rect x="' +
        t[1] +
        '" y="' +
        t[2] +
        '" width="' +
        (t[0].length * 8.2 + 28) +
        '" height="34" rx="17" fill="#0c0e11" opacity=".82"/><circle cx="' +
        (t[1] + 16) +
        '" cy="' +
        (t[2] + 17) +
        '" r="4" fill="#3ee6c4"/><text x="' +
        (t[1] + 28) +
        '" y="' +
        (t[2] + 22) +
        '" fill="#ebeef2" font-family="IBM Plex Sans, sans-serif" font-size="14">' +
        t[0] +
        '</text></g>';
    });
    return s + '</svg>';
  }
  function viewLogin() {
    const L = ui.login;
    const step = L.step || 'email';
    const locked = L.lockUntil > now();
    const e = L.errors || {};
    const banners = locked
      ? '<div class="banner" role="alert" data-testid="login-lockout">Too many failed attempts. Try again in ' +
        Math.ceil((L.lockUntil - now()) / 1000) +
        ' seconds.</div>'
      : L.banner
        ? '<div class="banner" role="alert" data-testid="login-error-banner">' + esc(L.banner) + '</div>'
        : '';
    const body =
      step === 'email'
        ? (authProviders.google
            ? '<button type="button" class="sso-btn" data-action="sso" data-value="google" data-testid="btn-google">' +
              icon('globe') +
              'Continue with Google</button>'
            : '') +
          (authProviders.apple
            ? '<button type="button" class="sso-btn" data-action="sso" data-value="apple" data-testid="btn-apple">' +
              icon('user') +
              'Continue with Apple</button>'
            : '') +
          (authProviders.google || authProviders.apple ? '<div class="or" aria-hidden="true">OR</div>' : '') +
          '<form data-form="auth-email" novalidate data-testid="login-form"><label for="login-email" class="visually-hidden">Email</label><input class="auth-inp' +
          (e.email ? ' invalid' : '') +
          '" id="login-email" name="email" type="email" autocomplete="username" placeholder="Enter your email" value="' +
          esc(L.email || '') +
          '" aria-invalid="' +
          !!e.email +
          '" aria-describedby="err-email" data-testid="input-email"><div class="err" id="err-email" data-testid="error-email">' +
          esc(e.email || '') +
          '</div><button class="auth-primary" data-testid="btn-continue-email">Continue with email</button></form>'
        : '<form data-form="auth-pw" novalidate data-testid="password-form"><div class="auth-who" data-testid="login-who"><span class="uavatar">' +
          esc(initials((userByEmail(L.email) || {}).name || L.email)) +
          '</span><span><b>' +
          esc((userByEmail(L.email) || {}).name || '') +
          '</b><small>' +
          esc(L.email) +
          '</small></span><button type="button" class="link-btn" data-action="change-email" data-testid="btn-change-email">Change</button></div>' +
          '<label for="login-password" class="visually-hidden">Password</label><div class="pw-wrap"><input class="auth-inp' +
          (e.password ? ' invalid' : '') +
          '" id="login-password" name="password" type="' +
          (L.showPw ? 'text' : 'password') +
          '" autocomplete="current-password" placeholder="Password" aria-invalid="' +
          !!e.password +
          '" aria-describedby="err-password" data-testid="input-password"><button type="button" data-action="toggle-password" data-testid="btn-toggle-password" aria-label="' +
          (L.showPw ? 'Hide password' : 'Show password') +
          '">' +
          (L.showPw ? 'Hide' : 'Show') +
          '</button></div>' +
          '<div class="err" id="err-password" data-testid="error-password">' +
          esc(e.password || '') +
          '</div><div class="banner warn" id="caps-warn" data-testid="caps-lock-warning" ' +
          (L.capsOn ? '' : 'hidden') +
          '>Caps Lock is on</div>' +
          '<div class="login-row"><label class="check"><input type="checkbox" name="remember" ' +
          (L.remember !== false ? 'checked' : '') +
          ' data-testid="checkbox-remember"> Keep me signed in</label><button type="button" class="link-btn" data-action="forgot" data-testid="link-forgot-password">Forgot password?</button></div>' +
          '<button class="auth-primary" data-testid="btn-login" ' +
          (L.loading || locked ? 'disabled' : '') +
          '>' +
          (L.loading ? 'Signing in…' : 'Sign in') +
          '</button></form>';
    return (
      '<div class="auth" data-testid="page-login"><header class="auth-top"><span class="brand-mini auth-brand">' +
      logoSvg() +
      'ERP Consultant Copilot</span></header><div class="auth-grid"><section class="auth-left">' +
      '<h1 class="auth-h" data-testid="page-title">Ask what your ledgers know</h1><p class="auth-sub">Your migration copilot for client ERP data</p><div class="auth-card" data-testid="auth-card">' +
      banners +
      body +
      '</div>' +
      '<button class="auth-ghost" data-action="demo-accounts" data-testid="btn-demo-accounts">' +
      icon('info', 'sm') +
      (L.showDemo ? 'Hide demo accounts' : 'Show demo accounts') +
      '</button>' +
      (L.showDemo
        ? '<div class="demo-acc" data-testid="demo-accounts"><table class="tbl"><thead><tr><th>Role</th><th>Sign in with</th><th>Account</th></tr></thead><tbody><tr><td><span class="pill role-admin">Admin</span></td><td>Email</td><td><code>admin@demo.com</code> / <code>Admin@123</code></td></tr><tr><td><span class="pill">User</span></td><td>Email</td><td><code>consultant@demo.com</code> / <code>Test@123</code></td></tr><tr><td><span class="pill">Suspended</span></td><td>Email</td><td><code>suspended@demo.com</code> / <code>Test@123</code></td></tr></tbody></table></div>'
        : '') +
      '</section><section class="auth-art" aria-hidden="true">' +
      authArt() +
      '</section></div></div>'
    );
  }
  function doLogin(u, via) {
    if (u.status !== 'active') {
      ui.login.banner = 'This account is suspended. Contact your administrator.';
      audit('login_blocked', u.email + ' via ' + via, u);
      save();
      render();
      return false;
    }
    session = { userId: u.id, email: u.email, remember: ui.login.remember !== false, provider: via, at: now() };
    saveSession();
    u.lastLogin = now();
    state.settings.displayName = u.name;
    if (!isAdmin() && !state.policy.allowLive) ui.model = 'local';
    ui.mode = 'ask';
    ui.chatFilter = 'all';
    ui.login = {
      email: '',
      remember: true,
      errors: {},
      banner: '',
      loading: false,
      showPw: false,
      attempts: 0,
      lockUntil: 0,
      capsOn: false,
      step: 'email',
    };
    audit('login', 'Signed in with ' + cap1(via));
    save();
    go(u.role === 'admin' ? 'admin' : 'new');
    toast('Signed in as ' + u.name + ' (' + (u.role === 'admin' ? 'Admin' : 'User') + ')');
    return true;
  }

  /* =================== Admin console =================== */
  ui.adm = {
    uq: '',
    urole: 'all',
    ustatus: 'all',
    table: 'companies',
    company: null,
    page: 0,
    dq: '',
    aq: '',
    aaction: 'all',
  };
  const ERP_DATA_LABELS = {
    companies: 'Companies',
    erp_modules: 'ERP Modules',
    chart_of_accounts: 'Chart of Accounts',
    partners: 'Business Partners',
    items: 'Items',
    documents: 'Invoices & Bills',
    payments: 'Payments',
    journal_entries: 'Journal Entries',
    financial_statements: 'Financial Statements',
    budgets: 'Budgets',
    fx_rates: 'Exchange Rates',
  };
  const ERP_DATA_SINGULAR = {
    companies: 'company',
    erp_modules: 'ERP module',
    chart_of_accounts: 'account',
    partners: 'business partner',
    items: 'item',
    documents: 'invoice or bill',
    payments: 'payment',
    journal_entries: 'journal entry',
    financial_statements: 'financial statement',
    budgets: 'budget',
    fx_rates: 'exchange rate',
  };
  // Columns that only accept these values (the server checks the same lists): shown as dropdowns.
  const ERP_FIXED_VALUES = {
    partners: { partner_type: ['Customer', 'Vendor'] },
    documents: { doc_type: ['Invoice', 'Bill'] },
    chart_of_accounts: { account_type: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'] },
  };
  // Columns usually picked from the values already in use: the form suggests those values.
  const ERP_LIST_COLUMNS = {
    companies: ['industry', 'country', 'city', 'erp_system', 'legacy_system', 'implementation_status'],
    erp_modules: ['module_name', 'status'],
    chart_of_accounts: ['account_subtype'],
    partners: ['category', 'country', 'payment_terms', 'status'],
    items: ['item_type'],
    documents: ['status'],
    payments: ['method'],
    budgets: ['department'],
  };
  const ERP_FORMAT_HINTS = { fiscal_year_start: 'MM-DD, e.g. 04-01', period: 'YYYY-MM, e.g. 2026-04' };
  // Set when the ERP data couldn't be refreshed; the older copy stays on screen with this message.
  let erpRefreshError = '';
  // True while Restore sample ERP data runs on the server.
  let erpRestoring = false;
  // How each collection links to the others; shown on the collection cards.
  const ERP_DATA_NOTES = {
    companies: 'Client companies · currency → Exchange Rates',
    erp_modules: 'Linked to Companies',
    chart_of_accounts: 'Linked to Companies',
    partners: 'Customers and vendors · linked to Companies',
    items: 'Linked to Companies',
    documents: 'Invoices (AR) and bills (AP) · linked to Business Partners',
    payments: 'Linked to Invoices & Bills',
    journal_entries: 'Linked to Chart of Accounts',
    financial_statements: 'Linked to Companies and Exchange Rates',
    budgets: 'Linked to Companies',
    fx_rates: 'Global reference data',
  };
  function roleMatrix() {
    const y = '<span class="ok">✓</span>',
      no = '<span class="muted">–</span>';
    const rows = [
      ['Chat with client agents', y, y],
      ['Query ERP data in Chat', 'Read and write, with confirmation', 'Read only'],
      ['Delete or update ERP records', 'Only through a Chat prompt', no],
      ['Create agents', y, state.policy.allowAgentCreate ? y : 'Turned off'],
      ['Delete agents', 'Any agent', 'Own agents only'],
      ['Upload documents', y, state.policy.allowUploads ? y : 'Turned off'],
      ['Nova Live AI', y, state.policy.allowLive ? y : 'Turned off'],
      ['Manage users', y, no],
      ['Browse ERP data', y, no],
      ['View audit log', y, no],
      ['Reset demo data', y, no],
    ];
    return (
      '<div class="table-wrap"><table class="tbl" data-testid="role-matrix"><thead><tr><th>Capability</th><th>Admin</th><th>User</th></tr></thead><tbody>' +
      rows
        .map(
          (r) =>
            '<tr><td class="wrap">' +
            r[0] +
            '</td><td class="wrap">' +
            r[1] +
            '</td><td class="wrap">' +
            r[2] +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></div>'
    );
  }
  // Chats are stored per browser: the server keeps the count each user's browser reports. For the
  // signed-in admin, this browser's own count is the freshest.
  function userChatCount(x) {
    const local = state.chats.filter((c) => c.ownerId === x.id && !c.temp).length;
    if (session && x.id === session.userId) return local;
    return Math.max(Number(x.chats) || 0, local);
  }
  function admUsers() {
    const A = ui.adm;
    const q = A.uq.trim().toLowerCase();
    return state.users.filter(
      (u) =>
        (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) &&
        (A.urole === 'all' || u.role === A.urole) &&
        (A.ustatus === 'all' || u.status === A.ustatus),
    );
  }
  function erpRecordCount() {
    return TABLES.reduce((n, t) => n + dbq1('SELECT COUNT(*) FROM ' + t), 0);
  }
  // Audit events matching the Audit log's search and action filter, newest first.
  function auditRows() {
    const A = ui.adm;
    const q = A.aq.trim().toLowerCase();
    return state.audit.filter(
      (a) =>
        (A.aaction === 'all' || a.action === A.aaction) &&
        (!q || (a.actor + ' ' + a.detail).toLowerCase().includes(q)),
    );
  }
  function viewAdminErpData() {
    const A = ui.adm;
    if (!DB)
      return (
        '<div class="empty" role="alert" data-testid="adm-erp-unavailable"><h2>ERP data unavailable</h2><p>The ERP data couldn’t be loaded' +
        (dbError ? ': ' + esc(dbError) : '.') +
        '</p><button class="btn" data-action="adm-erp-retry" data-testid="adm-btn-erp-retry">' +
        icon('refresh', 'sm') +
        'Retry</button></div>'
      );
    if (!TABLES.includes(A.table)) A.table = 'companies';
    return erpRefreshBanner() + viewAdminErpDataBody(A);
  }
  // Shown above the ERP data when a refresh failed: the records on screen are the last ones loaded.
  function erpRefreshBanner() {
    if (!erpRefreshError) return '';
    return (
      '<div class="banner" role="alert" data-testid="adm-erp-refresh-error">Couldn’t refresh the ERP data (' +
      esc(erpRefreshError) +
      '). The records below may be out of date. <button class="btn sm" data-action="adm-erp-retry" data-testid="adm-btn-erp-retry">Retry</button></div>'
    );
  }
  function viewAdminErpDataBody(A) {

    let company = null;
    if (A.company) {
      const result = dbq('SELECT * FROM companies WHERE company_id = ?', [A.company]);
      if (result.rows[0]) company = Object.fromEntries(result.cols.map((column, i) => [column, result.rows[0][i]]));
      else {
        A.company = null;
        A.table = 'companies';
      }
    }

    if (!A.company && A.table === 'companies' && !A.allCompanies) {
      return (
        '<div class="erp-section-heading"><div><h2>ERP data collections</h2><p class="card-sub">Browse records by type across all companies. Open a company from Companies to see only its records. New records are saved to MongoDB.</p></div></div><div class="erp-collection-grid" data-testid="adm-collection-cards">' +
        TABLES.map((table) => {
          const count = dbq1('SELECT COUNT(*) FROM ' + table);
          const subtitle = ERP_DATA_NOTES[table] || 'Records across all companies';
          return (
            '<button class="card erp-collection-card" data-action="adm-global-table" data-value="' +
            table +
            '" data-testid="adm-collection-card"><span><strong>' +
            esc(ERP_DATA_LABELS[table]) +
            '</strong><span class="badge">' +
            count +
            '</span></span><small>' +
            subtitle +
            '</small></button>'
          );
        }).join('') +
        '</div>'
      );
    }

    if (A.company && A.table === 'companies') {
      const fields = [
        'industry',
        'country',
        'city',
        'currency',
        'fiscal_year_start',
        'erp_system',
        'legacy_system',
        'implementation_status',
        'go_live_date',
        'employees',
        'subsidiaries',
        'contact_email',
      ];
      const sections = TABLES.filter((table) => table !== 'companies');
      return (
        '<div class="toolbar erp-detail-toolbar"><button class="btn" data-action="adm-company-back" data-testid="adm-company-back">' +
        icon('left', 'sm') +
        'All companies</button><span class="spacer"></span><span class="badge">' +
        esc(company.company_id) +
        '</span></div><section class="card erp-company-summary"><div><h2>' +
        esc(company.name) +
        '</h2><p class="card-sub">' +
        esc([company.industry, company.city, company.country].filter(Boolean).join(' · ')) +
        '</p></div><div class="erp-company-fields">' +
        fields
          .map(
            (field) =>
              '<div><small>' +
              esc(field.replace(/_/g, ' ')) +
              '</small><strong>' +
              esc(fmtCell(company[field])) +
              '</strong></div>',
          )
          .join('') +
        '</div></section><div class="erp-section-heading"><div><h2>Company data</h2><p class="card-sub">Choose a collection to view records for this company.</p></div><button class="btn danger-text" data-action="adm-delete-record" data-table="companies" data-id="' +
        esc(company.company_id) +
        '" data-testid="adm-delete-company">Delete company</button></div><div class="erp-collection-grid" data-testid="adm-company-sections">' +
        sections
          .map((table) => {
            const count =
              table === 'fx_rates'
                ? dbq1('SELECT COUNT(*) FROM fx_rates')
                : dbq1('SELECT COUNT(*) FROM ' + table + ' WHERE company_id = ?', [A.company]);
            const subtitle = ERP_DATA_NOTES[table] || 'View company records';
            return (
              '<button class="card erp-collection-card" data-action="adm-company-table" data-value="' +
              table +
              '" data-testid="adm-company-section"><span><strong>' +
              esc(ERP_DATA_LABELS[table]) +
              '</strong><span class="badge">' +
              count +
              '</span></span><small>' +
              subtitle +
              '</small></button>'
            );
          })
          .join('') +
        '</div>'
      );
    }

    const table = A.table;
    const columns = dbq('PRAGMA table_info(' + table + ')').rows;
    const filters = table !== 'fx_rates' && A.company ? ['company_id = ?'] : [];
    const params = filters.length ? [A.company] : [];
    if (A.dq.trim()) {
      // % and _ are LIKE wildcards: escape them (and the escape character) so they match literally.
      const term = A.dq.trim().replace(/[\\%_]/g, '\\$&');
      filters.push(
        '(' + columns.map((column) => 'CAST(' + column[1] + " AS TEXT) LIKE ? ESCAPE '\\'").join(' OR ') + ')',
      );
      columns.forEach(() => params.push('%' + term + '%'));
    }
    const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
    const total = dbq1('SELECT COUNT(*) FROM ' + table + where, params);
    const pages = Math.max(1, Math.ceil(total / 25));
    if (A.page >= pages) A.page = pages - 1;
    const data = dbq('SELECT * FROM ' + table + where + ' LIMIT 25 OFFSET ' + A.page * 25, params);
    const primaryKeyIndex = columns.findIndex((column) => column[5] === 1);
    const backLabel = company ? company.name : 'ERP Data';
    return (
      '<div class="toolbar erp-detail-toolbar"><button class="btn" data-action="adm-company-back" data-testid="adm-company-back">' +
      icon('left', 'sm') +
      'Back to ' +
      esc(backLabel) +
      '</button><h2 data-testid="adm-db-table-name">' +
      esc(ERP_DATA_LABELS[table]) +
      '</h2><span class="spacer"></span><button class="btn primary" data-action="adm-add-record" data-table="' +
      table +
      '" data-testid="adm-btn-add-record">' +
      icon('plus', 'sm') +
      'Add record</button></div>' +
      (table === 'fx_rates'
        ? '<p class="card-sub">Global exchange-rate reference data.</p>'
        : company
          ? '<p class="card-sub erp-company-context">Records for ' +
            esc(company.name) +
            ' (' +
            esc(company.company_id) +
            ').</p>'
          : '<p class="card-sub erp-company-context">Records across all companies.</p>') +
      '<section class="card erp-records-card"><div class="toolbar"><input class="inp grow" type="search" id="adm-dq" placeholder="Search any column" value="' +
      esc(A.dq) +
      '" data-testid="adm-db-search" aria-label="Search rows"><span class="count" data-testid="adm-db-row-count">' +
      plural(total, 'record') +
      '</span><button class="btn sm" data-action="adm-page" data-value="-1" data-testid="adm-db-prev" ' +
      (A.page <= 0 ? 'disabled' : '') +
      '>Previous</button><span class="count" data-testid="adm-db-page">Page ' +
      (A.page + 1) +
      ' of ' +
      pages +
      '</span><button class="btn sm" data-action="adm-page" data-value="1" data-testid="adm-db-next" ' +
      (A.page >= pages - 1 ? 'disabled' : '') +
      '>Next</button></div><div class="table-wrap"><table class="tbl dense" data-testid="adm-db-grid"><thead><tr>' +
      data.cols.map((column) => '<th>' + esc(column.replace(/_/g, ' ')) + '</th>').join('') +
      '<th>Actions</th>' +
      '</tr></thead><tbody>' +
      data.rows
        .map(
          (row) =>
            '<tr data-testid="adm-db-row">' +
            row.map((value) => '<td>' + esc(fmtCell(value)) + '</td>').join('') +
            '<td>' +
            (table === 'companies'
              ? '<button class="btn sm" data-action="adm-company" data-id="' +
                esc(row[primaryKeyIndex]) +
                '" data-testid="adm-company-open">Open</button> '
              : '') +
            '<button class="btn sm danger-text" data-action="adm-delete-record" data-table="' +
            table +
            '" data-id="' +
            esc(row[primaryKeyIndex]) +
            '" data-testid="adm-db-delete">Delete</button></td></tr>',
        )
        .join('') +
      '</tbody></table></div>' +
      (data.rows.length
        ? ''
        : '<div class="empty" data-testid="adm-db-empty" style="margin-top:10px">No records match.</div>') +
      '</section>'
    );
  }
  function viewAdmin(r) {
    const tab = r.tab,
      u = me();
    const nav = [
      ['dashboard', 'Dashboard', 'chart', 'admin'],
      ['users', 'Users', 'user', 'admin-users'],
      ['agents', 'Agents', 'bot', 'admin-agents'],
      ['database', 'ERP Data', 'book', 'admin-database'],
      ['audit', 'Audit log', 'list', 'admin-audit'],
      ['settings', 'Settings', 'sliders', 'admin-settings'],
    ];
    let title = '',
      body = '';
    if (tab === 'dashboard') {
      title = 'Dashboard';
      const today = businessToday();
      const overdueInvoices = DB
        ? dbq1("SELECT COUNT(*) FROM documents WHERE doc_type = 'Invoice' AND " + overdueSql(''), [today])
        : 0;
      const overdueBills = DB
        ? dbq1("SELECT COUNT(*) FROM documents WHERE doc_type = 'Bill' AND " + overdueSql(''), [today])
        : 0;
      const lossMakingCompanies = DB
        ? dbq1('SELECT COUNT(DISTINCT company_id) FROM financial_statements WHERE net_income < 0')
        : 0;
      const aiSignalCount = overdueInvoices + overdueBills + lossMakingCompanies;
      // When data didn't load, say so and show "—" rather than a misleading 0.
      const loadErr = typeof adminLoad === 'object' ? adminLoad : { users: '', audit: '' };
      const NA = '<span title="Not loaded">—</span>';
      const dbNum = (n) => (DB ? Number(n || 0).toLocaleString('en-US') : NA);
      const userNum = (n) => (loadErr.users ? NA : n);
      const problems = [
        !DB && !snapshotLoading ? 'ERP data: ' + (dbError || 'not loaded') : '',
        loadErr.users ? 'Users: ' + loadErr.users : '',
        loadErr.audit ? 'Recent activity: ' + loadErr.audit : '',
      ].filter(Boolean);
      const loadBanner = problems.length
        ? '<div class="banner dash-load-error" role="alert" data-testid="adm-dashboard-error"><span><b>Some dashboard data couldn’t be loaded.</b> ' +
          esc(problems.join(' · ')) +
          '</span><button class="btn sm" data-action="adm-retry-load" data-testid="adm-dashboard-retry">' +
          icon('refresh', 'sm') +
          'Retry</button></div>'
        : '';
      const briefingPrompt =
        'Using the live ERP data, create an executive briefing. Summarize overdue receivables and payables, highlight companies with negative net income, and recommend the three highest-priority actions. Group financial figures by company and currency.';
      const aiSignals = [
        {
          key: 'receivables',
          title: 'Receivables radar',
          count: overdueInvoices,
          description: 'Overdue invoices to prioritize',
          prompt:
            'Analyze invoices that are unpaid and past their due date. Rank them by total within each company and currency. Show invoice and customer IDs, due dates, and a suggested collection priority.',
        },
        {
          key: 'payables',
          title: 'Payables watch',
          count: overdueBills,
          description: 'Overdue bills to review',
          prompt:
            'Analyze bills that are unpaid and past their due date. Rank them by total within each company and currency. Show bill and vendor IDs and suggest a payment priority.',
        },
        {
          key: 'profitability',
          title: 'Profitability watch',
          count: lossMakingCompanies,
          description: 'Companies reporting a net loss',
          prompt:
            'Review financial statements by company and fiscal year. Identify companies with negative net income or worsening net income year over year, show the figures, and suggest what to investigate.',
        },
      ];
      body =
        loadBanner +
        '<div class="stats" data-testid="admin-stats"><div class="stat"><b data-testid="adm-stat-users">' +
        userNum(state.users.length) +
        '</b><span>Users (' +
        userNum(state.users.filter((x) => x.role === 'admin').length) +
        ' admin)</span></div><div class="stat"><b data-testid="adm-stat-suspended">' +
        userNum(state.users.filter((x) => x.status !== 'active').length) +
        '</b><span>Suspended</span></div><div class="stat"><b data-testid="adm-stat-agents">' +
        state.agents.length +
        '</b><span>Agents</span></div><div class="stat"><b data-testid="adm-stat-docs">' +
        state.docs.length +
        '</b><span>Documents</span></div><div class="stat"><b data-testid="adm-stat-chats">' +
        state.chats.length +
        '</b><span>Chats, all users</span></div><div class="stat"><b data-testid="adm-stat-companies">' +
        dbNum(DB ? dbq1('SELECT COUNT(*) FROM companies') : 0) +
        '</b><span>Companies</span></div><div class="stat"><b data-testid="adm-stat-ai-signals">' +
        dbNum(aiSignalCount) +
        '</b><span>AI signals</span></div></div>' +
        '<div class="admin-ai-dashboard" data-testid="adm-ai-dashboard"><section class="card ai-briefing-card"><div class="ai-briefing-header"><div><span class="ai-briefing-kicker">' +
        icon('spark', 'sm') +
        'AI COMMAND CENTER</span><h2>Operations briefing</h2><p class="card-sub">Live ERP signals with one-click Copilot analysis.</p></div><button class="btn primary" data-action="adm-try-chat" data-value="' +
        esc(briefingPrompt) +
        '" data-testid="adm-ai-briefing-action">' +
        icon('spark', 'sm') +
        'Generate briefing</button></div><div class="ai-signal-grid" data-testid="adm-ai-signals">' +
        aiSignals
          .map(
            (signal) =>
              '<button class="ai-signal-card" data-action="adm-try-chat" data-value="' +
              esc(signal.prompt) +
              '" data-signal="' +
              signal.key +
              '" data-testid="adm-ai-signal"><span class="ai-signal-title">' +
              esc(signal.title) +
              '</span><strong class="ai-signal-count">' +
              dbNum(signal.count) +
              '</strong><small class="ai-signal-description">' +
              esc(signal.description) +
              '</small><span class="ai-signal-action">Ask Copilot ' +
              icon('right', 'sm') +
              '</span></button>',
          )
          .join('') +
        '</div></section><section class="card"><h2>Recent activity</h2><div class="list-rows" style="margin-top:8px" data-testid="adm-recent-audit">' +
        (state.audit
          .slice(0, 8)
          .map(
            (a) =>
              '<div><span class="pill">' +
              esc(a.action) +
              '</span><span style="flex:1;min-width:0" class="wrap">' +
              esc(a.detail) +
              '<small class="muted" style="display:block">' +
              esc(a.actor) +
              ' · ' +
              fmtAgo(a.ts) +
              '</small></span></div>',
          )
          .join('') ||
          (loadErr.audit
            ? '<div class="muted" data-testid="adm-recent-audit-error">Recent activity couldn’t be loaded. Use Retry above.</div>'
            : '<div class="muted">No activity yet.</div>')) +
        '</div></section></div>' +
        '<section class="card" style="margin-top:14px"><h2>Roles and access</h2><p class="card-sub">What each role can do in this workspace. User limits marked “Turned off” are set in Settings.</p>' +
        roleMatrix() +
        '</section>';
    } else if (tab === 'users') {
      title = 'Users';
      const A = ui.adm;
      const list = admUsers();
      body =
        '<div class="toolbar"><input class="inp grow" type="search" id="adm-uq" placeholder="Search name or email" value="' +
        esc(A.uq) +
        '" data-testid="adm-input-user-search" aria-label="Search users"><select class="inp" id="adm-urole" data-testid="adm-select-role-filter" aria-label="Role"><option value="all">All roles</option><option value="admin"' +
        (A.urole === 'admin' ? ' selected' : '') +
        '>Admin</option><option value="user"' +
        (A.urole === 'user' ? ' selected' : '') +
        '>User</option></select><select class="inp" id="adm-ustatus" data-testid="adm-select-status-filter" aria-label="Status"><option value="all">All statuses</option><option value="active"' +
        (A.ustatus === 'active' ? ' selected' : '') +
        '>Active</option><option value="suspended"' +
        (A.ustatus === 'suspended' ? ' selected' : '') +
        '>Suspended</option></select><span class="count" data-testid="adm-user-count">' +
        plural(list.length, 'user') +
        '</span><button class="btn primary" data-action="adm-add-user" data-testid="adm-btn-add-user">' +
        icon('plus', 'sm') +
        'Add user</button></div>' +
        '<section class="card" style="padding:6px 12px"><div class="table-wrap"><table class="tbl" data-testid="adm-user-table"><thead><tr><th>User</th><th>Role</th><th>Sign-in</th><th>Status</th><th>Last sign-in</th><th>Chats</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>' +
        list
          .map((x) => {
            const self = x.id === u.id;
            return (
              '<tr data-testid="adm-user-row" data-user-id="' +
              x.id +
              '"><td class="name"><span data-testid="adm-user-name">' +
              esc(x.name) +
              '</span><small class="muted" style="display:block;font-weight:400" data-testid="adm-user-email">' +
              esc(x.email) +
              '</small></td><td><span class="pill ' +
              (x.role === 'admin' ? 'role-admin' : '') +
              '" data-testid="adm-user-role">' +
              cap1(x.role) +
              '</span></td><td data-testid="adm-user-provider">' +
              cap1(x.provider) +
              '</td><td><span class="pill ' +
              (x.status === 'active' ? 'accent' : 'warn') +
              '" data-testid="adm-user-status">' +
              cap1(x.status) +
              '</span></td><td>' +
              (x.lastLogin ? fmtAgo(x.lastLogin) : 'Never') +
              '</td><td data-testid="adm-user-chats">' +
              userChatCount(x) +
              '</td>' +
              '<td><button class="btn sm ghost" data-action="adm-edit-user" data-id="' +
              x.id +
              '" data-testid="adm-btn-edit-user" aria-label="Edit ' +
              esc(x.name) +
              '">Edit</button><button class="btn sm ghost" data-action="adm-toggle-user" data-id="' +
              x.id +
              '" data-testid="adm-btn-toggle-status" aria-label="' +
              (x.status === 'active' ? 'Suspend ' : 'Activate ') +
              esc(x.name) +
              '" ' +
              (self ? 'disabled title="You can’t suspend yourself"' : '') +
              '>' +
              (x.status === 'active' ? 'Suspend' : 'Activate') +
              '</button>' +
              (x.provider === 'email'
                ? '<button class="btn sm ghost" data-action="adm-reset-pw" data-id="' +
                  x.id +
                  '" data-testid="adm-btn-reset-password" aria-label="Reset password for ' +
                  esc(x.name) +
                  '">Reset password</button>'
                : '') +
              '<button class="btn sm ghost danger-text" data-action="adm-delete-user" data-id="' +
              x.id +
              '" data-testid="adm-btn-delete-user" aria-label="Delete ' +
              esc(x.name) +
              '" ' +
              (self ? 'disabled title="You can’t delete yourself"' : '') +
              '>Delete</button></td></tr>'
            );
          })
          .join('') +
        '</tbody></table></div>' +
        (list.length
          ? ''
          : '<div class="empty" data-testid="adm-users-empty" style="margin:12px 0">No users match these filters.</div>') +
        '</section>';
      // The list couldn't be loaded: say so and offer Retry instead of showing a stale or empty table.
      if (typeof adminLoad === 'object' && adminLoad.users)
        body =
          '<div class="banner dash-load-error" role="alert" data-testid="adm-users-error"><span><b>Users couldn’t be loaded.</b> ' +
          esc(adminLoad.users) +
          '</span><button class="btn sm" data-action="adm-retry-load" data-testid="adm-users-retry">' +
          icon('refresh', 'sm') +
          'Retry</button></div>' +
          body;
    } else if (tab === 'agents') {
      title = 'Agents';
      // No agents: show only the empty state, not an empty table.
      body = !state.agents.length
        ? '<section class="card" style="padding:6px 12px"><div class="empty" data-testid="adm-agents-empty" style="margin:12px 0">No agents.</div></section>'
        : '<section class="card" style="padding:6px 12px"><div class="table-wrap"><table class="tbl" data-testid="adm-agent-table"><thead><tr><th>Agent</th><th>Client</th><th>Owner</th><th>Documents</th><th>Chats</th><th>Created</th><th></th></tr></thead><tbody>' +
        state.agents
          .map((a) => {
            const o = state.users.find((x) => x.id === a.ownerId);
            return (
              '<tr data-testid="adm-agent-row"><td class="name" title="' +
              esc(a.name) +
              '" data-testid="adm-agent-name">' +
              avatar(a, 'xs') +
              ' ' +
              esc(a.name) +
              '</td><td title="' +
              esc(a.client) +
              '">' +
              esc(a.client) +
              '</td><td data-testid="adm-agent-owner">' +
              esc(o ? o.name : 'Deleted user') +
              '</td><td>' +
              agentDocs(a.id).length +
              '</td><td>' +
              state.chats.filter((c) => c.agentId === a.id).length +
              '</td><td data-testid="adm-agent-created" title="' +
              esc(a.createdAt ? fmtDay(a.createdAt) : '') +
              '">' +
              fmtAgo(a.createdAt) +
              '</td><td><a class="btn sm ghost" href="#agent-' +
              a.id +
              '" data-testid="adm-btn-open-agent">Open</a><button class="btn sm ghost danger-text" data-action="delete-agent" data-id="' +
              a.id +
              '" data-testid="adm-btn-delete-agent">Delete</button></td></tr>'
            );
          })
          .join('') +
        '</tbody></table></div></section>';
    } else if (tab === 'database') {
      title = 'ERP Data';
      body = viewAdminErpData();
    } else if (tab === 'audit') {
      title = 'Audit log';
      const A = ui.adm;
      const acts = [...new Set(state.audit.map((a) => a.action))].sort();
      const list = auditRows();
      body =
        '<div class="toolbar"><input class="inp grow" type="search" id="adm-aq" placeholder="Search actor or detail" value="' +
        esc(A.aq) +
        '" data-testid="adm-audit-search" aria-label="Search log"><select class="inp" id="adm-aaction" data-testid="adm-audit-action" aria-label="Action"><option value="all">All actions</option>' +
        acts.map((a) => '<option' + (A.aaction === a ? ' selected' : '') + '>' + esc(a) + '</option>').join('') +
        '</select><span class="count" data-testid="adm-audit-count">' +
        plural(list.length, 'event') +
        '</span><button class="btn" data-action="adm-export-audit" data-testid="adm-btn-export-audit">' +
        icon('download', 'sm') +
        'Export CSV</button></div>' +
        (adminLoad.auditTotal > state.audit.length
          ? '<p class="card-sub" data-testid="adm-audit-limit-note">Showing the latest ' +
            state.audit.length.toLocaleString('en-US') +
            ' of ' +
            adminLoad.auditTotal.toLocaleString('en-US') +
            ' events. Search, the action filter and Export CSV cover these ' +
            state.audit.length.toLocaleString('en-US') +
            '.</p>'
          : '') +
        '<section class="card" style="padding:6px 12px"><div class="table-wrap"><table class="tbl" data-testid="adm-audit-table"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead><tbody>' +
        list
          .map(
            (a) =>
              '<tr data-testid="adm-audit-row"><td>' +
              fmtDate(a.ts) +
              '</td><td>' +
              esc(a.actor) +
              '</td><td><span class="pill">' +
              esc(a.action) +
              '</span></td><td class="wrap">' +
              esc(a.detail) +
              '</td></tr>',
          )
          .join('') +
        '</tbody></table></div>' +
        (list.length
          ? ''
          : '<div class="empty" style="margin:12px 0" data-testid="adm-audit-empty">No events yet.</div>') +
        '</section>';
    } else {
      title = 'Settings';
      const P = state.policy;
      const sw = (k, t, d) =>
        '<div class="switch-row"><div class="sr-text"><span>' +
        t +
        '</span><small>' +
        d +
        '</small></div><span class="switch"><input type="checkbox" role="switch" data-action="adm-policy" data-value="' +
        k +
        '" ' +
        (P[k] ? 'checked' : '') +
        ' aria-label="' +
        esc(t) +
        '" data-testid="adm-switch-' +
        k +
        '"><span></span></span></div>';
      body =
        '<div class="stack"><section class="card"><h2>User permissions</h2><p class="card-sub">Limits for the User role. Admins always keep full access.</p>' +
        sw('allowLive', 'Allow Nova Live AI', 'Users can switch to AI answers that use their Claude account.') +
        sw('allowUploads', 'Allow document uploads', 'Users can upload files and add text to knowledge bases.') +
        sw('allowAgentCreate', 'Allow agent creation', 'Users can create their own agents.') +
        '</section>' +
        '<section class="card"><h2>ERP Data</h2><p class="card-sub">ERP records are stored in MongoDB. Chat queries use a fresh server snapshot across ' +
        TABLES.length +
        ' collections.</p><div class="ac-actions" style="margin-top:12px"><button class="btn" data-action="adm-export-sql" data-testid="adm-btn-export-sql">' +
        icon('download', 'sm') +
        'Export current data as SQL</button><button class="btn danger-text" data-action="adm-restore-db" data-testid="adm-btn-restore-db"' +
        (erpRestoring ? ' disabled aria-busy="true">' + '<span class="btn-spinner" aria-hidden="true"></span>Restoring…' : '>' + icon('refresh', 'sm') + 'Restore sample ERP data') +
        '</button></div></section>' +
        '<section class="card"><h2>Workspace data</h2><p class="card-sub">Restores sample agents, documents, chats, users and schedules.</p><div class="ac-actions" style="margin-top:12px"><button class="btn danger-text" data-action="reset-data" data-testid="adm-btn-reset-data">Reset demo data</button></div></section></div>';
    }
    return (
      '<div class="adm" data-testid="admin-layout"><aside class="adm-rail" data-testid="admin-nav"><div class="adm-brand">' +
      logoSvg() +
      '<div><b>Control Room</b><small>Admin console</small></div></div><nav class="adm-nav">' +
      nav
        .map(
          (n) =>
            '<a href="#' +
            n[3] +
            '" class="adm-link" data-testid="admin-nav-' +
            n[0] +
            '" ' +
            (tab === n[0] ? 'aria-current="page"' : '') +
            '>' +
            icon(n[2]) +
            n[1] +
            '</a>',
        )
        .join('') +
      '</nav><div class="adm-sep"></div><a href="#new" class="adm-link" data-testid="admin-open-chat">' +
      icon('chat') +
      'Open chat workspace</a><span class="spacer"></span>' +
      '<div class="adm-me"><span class="uavatar">' +
      esc(initials(u.name)) +
      '</span><div style="min-width:0"><b data-testid="admin-name">' +
      esc(u.name) +
      '</b><small>' +
      esc(u.email) +
      '</small></div><span class="pill role-admin" data-testid="user-role">Admin</span></div><button class="adm-link" data-action="logout" data-testid="admin-logout">' +
      icon('logout') +
      'Log out</button></aside>' +
      '<main class="adm-main" data-testid="admin-main"><header class="adm-head"><div><span class="adm-crumb">Admin console</span><h1 data-testid="page-title">' +
      title +
      '</h1></div><span class="spacer"></span><button class="iconbtn" data-action="toggle-theme" data-testid="btn-theme" aria-label="Switch theme">' +
      icon(resolvedDark() ? 'sun' : 'moon') +
      '</button></header><div class="adm-body">' +
      body +
      '</div></main></div>'
    );
  }
  function modalX(m) {
    const e = m.errors || {},
      v = m.values || {};
    if (m.type === 'x-user') {
      return (
        '<form data-form="x-user" data-id="' +
        (m.id || '') +
        '" novalidate>' +
        mHead(m.id ? 'Edit user' : 'Add user') +
        '<div class="modal-body">' +
        '<label class="lbl" for="xu-name">Full name</label><input class="inp' +
        (e.name ? ' invalid' : '') +
        '" id="xu-name" name="name" maxlength="60" value="' +
        esc(v.name || '') +
        '" data-testid="adm-input-user-name">' +
        fieldErr(e, 'name', 'adm-error-user-name') +
        '<label class="lbl" for="xu-email">Email</label><input class="inp' +
        (e.email ? ' invalid' : '') +
        '" id="xu-email" name="email" type="email" value="' +
        esc(v.email || '') +
        '" data-testid="adm-input-user-email" autocomplete="off">' +
        fieldErr(e, 'email', 'adm-error-user-email') +
        '<div class="grid2"><div><label class="lbl" for="xu-role">Role</label><select class="inp' +
        (e.role ? ' invalid' : '') +
        '" id="xu-role" name="role" data-testid="adm-select-user-role"><option value="user"' +
        (v.role !== 'admin' ? ' selected' : '') +
        '>User</option><option value="admin"' +
        (v.role === 'admin' ? ' selected' : '') +
        '>Admin</option></select>' +
        fieldErr(e, 'role', 'adm-error-user-role') +
        '</div>' +
        '<div><span class="lbl">Sign-in method</span><p class="card-sub">Email and password. Users can also link Google or Apple.</p></div></div>' +
        (m.id
          ? ''
          : '<label class="lbl" for="xu-pw">Password</label><input class="inp' +
            (e.password ? ' invalid' : '') +
            '" id="xu-pw" name="password" type="password" data-testid="adm-input-user-password">' +
            fieldErr(e, 'password', 'adm-error-user-password') +
            '<div class="help"><span>At least 10 characters with a letter and a number.</span></div>') +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="adm-btn-save-user">' +
        (m.id ? 'Save changes' : 'Add user') +
        '</button></div></form>'
      );
    }
    if (m.type === 'x-erp-record') {
      const table = TABLES.includes(m.table) ? m.table : 'companies';
      const cols = dbq('PRAGMA table_info(' + table + ')').rows;
      const foreignKeys = dbq('PRAGMA foreign_key_list(' + table + ')').rows;
      const inputs = cols
        .map((column) => {
          const name = column[1];
          const type = String(column[2] || '').toUpperCase();
          const required = column[3] === 1 || column[5] === 1;
          const value =
            v[name] !== undefined
              ? v[name]
              : name === 'company_id' && m.companyId
                ? m.companyId
                : name === 'currency' && table === 'documents' && m.companyId
                  ? dbq1('SELECT currency FROM companies WHERE company_id = ?', [m.companyId]) || ''
                  : '';
          const id = 'erp-record-' + name;
          const label = name.replace(/_/g, ' ');
          const fieldMessage = fieldErr(e, name, 'erp-record-error-' + name);
          const foreignKey = foreignKeys.find((key) => key[3] === name);
          if (name === 'company_id' && m.companyId) {
            return (
              '<label class="lbl" for="' +
              id +
              '">' +
              esc(label) +
              ' <span class="opt">Required</span></label><input class="inp" id="' +
              id +
              '" name="' +
              name +
              '" value="' +
              esc(m.companyId) +
              '" readonly data-testid="erp-record-field-' +
              name +
              '">' +
              fieldMessage
            );
          }
          if (foreignKey) {
            const target = foreignKey[2];
            const targetKey = foreignKey[4];
            const targetCols = dbq('PRAGMA table_info(' + target + ')').rows;
            const displayColumn =
              targetCols.find((targetCol) => ['name', 'account_name', 'module_name', 'sku'].includes(targetCol[1])) ||
              targetCols.find((targetCol) => targetCol[1] !== targetKey && targetCol[1] !== 'company_id');
            const displayKey = displayColumn ? displayColumn[1] : targetKey;
            const scoped = m.companyId && targetCols.some((targetCol) => targetCol[1] === 'company_id');
            const includeCompanyId =
              !scoped && targetKey !== 'company_id' && targetCols.some((targetCol) => targetCol[1] === 'company_id');
            const choices = dbq(
              'SELECT ' +
                targetKey +
                ', ' +
                displayKey +
                (includeCompanyId ? ', company_id' : '') +
                ' FROM ' +
                target +
                (scoped ? ' WHERE company_id = ?' : '') +
                ' ORDER BY ' +
                displayKey,
              scoped ? [m.companyId] : [],
            ).rows;
            return (
              '<label class="lbl" for="' +
              id +
              '">' +
              esc(label) +
              (required ? ' <span class="opt">Required</span>' : '') +
              '</label><select class="inp' +
              (e[name] ? ' invalid' : '') +
              '" id="' +
              id +
              '" name="' +
              esc(name) +
              '" aria-describedby="erp-record-error-' +
              esc(name) +
              '" data-testid="erp-record-field-' +
              esc(name) +
              '"><option value="">Select ' +
              esc(label) +
              '</option>' +
              choices
                .map(
                  (choice) =>
                    '<option value="' +
                    esc(choice[0]) +
                    '"' +
                    (String(value) === String(choice[0]) ? ' selected' : '') +
                    '>' +
                    esc(choice[0] + ' — ' + choice[1] + (includeCompanyId ? ' (' + choice[2] + ')' : '')) +
                    '</option>',
                )
                .join('') +
              '</select>' +
              fieldMessage
            );
          }
          const fixed = (ERP_FIXED_VALUES[table] || {})[name];
          if (fixed) {
            return (
              '<label class="lbl" for="' +
              id +
              '">' +
              esc(label) +
              (required ? ' <span class="opt">Required</span>' : '') +
              '</label><select class="inp' +
              (e[name] ? ' invalid' : '') +
              '" id="' +
              id +
              '" name="' +
              esc(name) +
              '" aria-describedby="erp-record-error-' +
              esc(name) +
              '" data-testid="erp-record-field-' +
              esc(name) +
              '"><option value="">Select ' +
              esc(label) +
              '</option>' +
              fixed
                .map(
                  (option) =>
                    '<option' + (String(value) === option ? ' selected' : '') + '>' + esc(option) + '</option>',
                )
                .join('') +
              '</select>' +
              fieldMessage
            );
          }
          const suggestions = (ERP_LIST_COLUMNS[table] || []).includes(name)
            ? dbq('SELECT DISTINCT ' + name + ' FROM ' + table + ' WHERE ' + name + " IS NOT NULL AND " + name + " <> '' ORDER BY 1").rows.map((row) => row[0])
            : [];
          const listId = 'erp-record-list-' + name;
          const hint = ERP_FORMAT_HINTS[name];
          const inputType = type === 'DATE' ? 'date' : /^(INTEGER|REAL|NUMERIC|DECIMAL)/.test(type) ? 'number' : 'text';
          const step = /^INTEGER/.test(type) ? '1' : 'any';
          const maxLength = (type.match(/VARCHAR\((\d+)\)/) || [])[1];
          return (
            '<label class="lbl" for="' +
            id +
            '">' +
            esc(label) +
            (required ? ' <span class="opt">Required</span>' : '') +
            '</label><input class="inp' +
            (e[name] ? ' invalid' : '') +
            '" id="' +
            id +
            '" name="' +
            esc(name) +
            '" type="' +
            inputType +
            '" ' +
            (inputType === 'number' ? 'step="' + step + '" ' : '') +
            (maxLength ? 'maxlength="' + maxLength + '" ' : '') +
            (suggestions.length ? 'list="' + listId + '" autocomplete="off" ' : '') +
            (hint ? 'placeholder="' + esc(hint) + '" ' : '') +
            'value="' +
            esc(value) +
            '" ' +
            (name === 'company_id' && m.companyId ? 'readonly ' : '') +
            'aria-describedby="erp-record-error-' +
            esc(name) +
            '" data-testid="erp-record-field-' +
            esc(name) +
            '">' +
            (suggestions.length
              ? '<datalist id="' +
                listId +
                '">' +
                suggestions.map((option) => '<option value="' + esc(option) + '">').join('') +
                '</datalist>'
              : '') +
            fieldMessage
          );
        })
        .join('');
      return (
        '<form data-form="x-erp-record" data-table="' +
        table +
        '" novalidate>' +
        mHead('Add ' + (ERP_DATA_SINGULAR[table] || table)) +
        '<div class="modal-body erp-record-form">' +
        '<p class="card-sub">This record will be saved to MongoDB.</p>' +
        (m.banner ? '<div class="banner" role="alert">' + esc(m.banner) + '</div>' : '') +
        inputs +
        '</div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal" data-testid="btn-cancel">Cancel</button><button class="btn primary" data-testid="adm-btn-save-record"' +
        (m.saving ? ' disabled>Saving…' : '>Save record') +
        '</button></div></form>'
      );
    }
    return '';
  }
  function sqlDump() {
    let s = '-- ERP Consultant Copilot data export ' + new Date().toISOString() + '\nSET FOREIGN_KEY_CHECKS=0;\n';
    dbq("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY rowid").rows.forEach(([t, ddl]) => {
      s += '\n' + ddl + ';\n';
      const r = dbq('SELECT * FROM ' + t);
      for (let i = 0; i < r.rows.length; i += 100)
        s +=
          'INSERT INTO ' +
          t +
          ' (' +
          r.cols.join(',') +
          ') VALUES\n' +
          r.rows
            .slice(i, i + 100)
            .map(
              (x) =>
                '(' +
                x
                  .map((v) =>
                    v == null ? 'NULL' : typeof v === 'number' ? v : "'" + String(v).replace(/'/g, "''") + "'",
                  )
                  .join(',') +
                ')',
            )
            .join(',\n') +
          ';\n';
    });
    return s + 'SET FOREIGN_KEY_CHECKS=1;\n';
  }

  /* =================== New event handling =================== */
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('[data-action="logout"]');
      if (el && me()) {
        audit('logout', 'Signed out');
        save();
      }
    },
    true,
  );
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.matches('input') || el.disabled) return;
    const a = el.dataset.action,
      id = el.dataset.id,
      val = el.dataset.value;
    switch (a) {
      case 'change-email':
        ui.login.step = 'email';
        ui.login.errors = {};
        ui.login.banner = '';
        render();
        setTimeout(() => {
          const x = $('#login-email');
          if (x) x.focus();
        }, 0);
        break;
      case 'demo-accounts':
        ui.login.showDemo = !ui.login.showDemo;
        render();
        break;
      case 'confirm-write': {
        const f = findMsg(id);
        if (!f || !f.msg.pending || f.msg.pending.status !== 'pending') break;
        const p = f.msg.pending;
        if (!isAdmin()) {
          toast('Only admins can change the database.', 'error');
          break;
        }
        try {
          DB.run('PRAGMA foreign_keys=ON;');
          DB.run(p.sql, p.params);
          p.changed = DB.getRowsModified();
          p.status = 'done';
          saveDb();
          audit(
            'db_' + p.verb,
            p.summary.replace(/\*\*/g, '') + ' ' + fillSql(p.sql, p.params) + ' (' + p.changed + ' rows)',
          );
          toast((p.verb === 'delete' ? 'Deleted ' : 'Updated ') + plural(p.changed, 'row'));
        } catch (err) {
          p.status = 'error';
          p.error = 'The change failed: ' + err.message;
        }
        save();
        render();
        break;
      }
      case 'cancel-write': {
        const f = findMsg(id);
        if (f && f.msg.pending && f.msg.pending.status === 'pending') {
          f.msg.pending.status = 'cancelled';
          save();
          render();
          toast('Change cancelled');
        }
        break;
      }
      case 'adm-add-user':
        openModal({ type: 'x-user', values: { role: 'user', provider: 'email' }, errors: {} });
        break;
      case 'adm-edit-user': {
        const u = state.users.find((x) => x.id === id);
        if (u) openModal({ type: 'x-user', id, values: Object.assign({}, u), errors: {} });
        break;
      }
      case 'adm-toggle-user': {
        const u = state.users.find((x) => x.id === id);
        if (!u || u.id === session.userId) break;
        if (
          u.status === 'active' &&
          u.role === 'admin' &&
          state.users.filter((x) => x.role === 'admin' && x.status === 'active').length <= 1
        ) {
          toast('You can’t suspend the last active admin.', 'error');
          break;
        }
        u.status = u.status === 'active' ? 'suspended' : 'active';
        audit(u.status === 'active' ? 'user_activated' : 'user_suspended', u.email);
        save();
        render();
        toast(u.name + (u.status === 'active' ? ' activated' : ' suspended'));
        break;
      }
      case 'adm-reset-pw': {
        const u = state.users.find((x) => x.id === id);
        if (!u) break;
        confirmBox(
          'Reset password?',
          '“' + u.name + '” will need to sign in with a temporary password.',
          'Reset password',
          false,
          () => {
            u.password = 'Temp@1234';
            audit('password_reset', u.email);
            save();
            render();
            toast('Temporary password for ' + u.email + ': Temp@1234');
          },
        );
        break;
      }
      case 'adm-delete-user': {
        const u = state.users.find((x) => x.id === id);
        if (!u) break;
        if (u.id === session.userId) {
          toast('You can’t delete your own account.', 'error');
          break;
        }
        if (u.role === 'admin' && state.users.filter((x) => x.role === 'admin').length <= 1) {
          toast('You can’t delete the last admin.', 'error');
          break;
        }
        const cc = state.chats.filter((c) => c.ownerId === u.id).length;
        confirmBox(
          'Delete user?',
          '“' +
            u.name +
            '” (' +
            u.email +
            ') and their ' +
            plural(cc, 'chat') +
            ' will be deleted. Agents they created move to you.',
          'Delete user',
          true,
          () => {
            state.users = state.users.filter((x) => x.id !== u.id);
            state.chats = state.chats.filter((c) => c.ownerId !== u.id);
            state.agents.forEach((a) => {
              if (a.ownerId === u.id) a.ownerId = session.userId;
            });
            audit('user_deleted', u.email);
            save();
            render();
            toast('User deleted');
          },
        );
        break;
      }
      case 'adm-company':
        ui.adm.company = id;
        ui.adm.allCompanies = false;
        ui.adm.table = 'companies';
        ui.adm.page = 0;
        ui.adm.dq = '';
        erpHistory();
        render();
        break;
      case 'adm-company-back':
        if (ui.adm.company && ui.adm.table !== 'companies') ui.adm.table = 'companies';
        else if (ui.adm.company) {
          // From a company's page back to the Companies collection.
          ui.adm.company = null;
          ui.adm.allCompanies = true;
          ui.adm.table = 'companies';
        } else {
          ui.adm.company = null;
          ui.adm.allCompanies = false;
          ui.adm.table = 'companies';
        }
        ui.adm.page = 0;
        ui.adm.dq = '';
        erpHistory();
        render();
        break;
      case 'adm-company-table':
        ui.adm.table = val;
        ui.adm.page = 0;
        ui.adm.dq = '';
        erpHistory();
        render();
        break;
      case 'adm-global-table':
        ui.adm.company = null;
        ui.adm.allCompanies = val === 'companies';
        ui.adm.table = val;
        ui.adm.page = 0;
        ui.adm.dq = '';
        erpHistory();
        render();
        break;
      case 'adm-add-record':
        openModal({
          type: 'x-erp-record',
          table: el.dataset.table,
          companyId: el.dataset.table === 'companies' ? null : ui.adm.company,
          values: {},
          errors: {},
        });
        break;
      case 'adm-delete-record': {
        const table = el.dataset.table;
        const primaryKey = TABLES.includes(table)
          ? dbq('PRAGMA table_info(' + table + ')').rows.find((column) => column[5] === 1)
          : null;
        if (!primaryKey || !id) {
          toast('This ERP record can’t be identified for deletion.', 'error');
          break;
        }
        confirmBox(
          table === 'companies' ? 'Delete company?' : 'Delete ERP record?',
          'Delete ' +
            (ERP_DATA_LABELS[table] || table) +
            ' record ' +
            id +
            '? Any records that depend on it will also be deleted.',
          'Delete record',
          true,
          () =>
            api('/api/data/records/' + encodeURIComponent(table) + '/' + encodeURIComponent(id), {
              method: 'DELETE',
            })
              .then(async (result) => {
                await loadSnapshot();
                await refreshAdminData();
                if (table === 'companies') {
                  ui.adm.company = null;
                  ui.adm.table = 'companies';
                }
                render();
                toast(
                  'Deleted ' +
                    plural(result.totalDeleted, 'record') +
                    (result.totalDeleted > 1 ? ', including related records' : ''),
                );
              })
              .catch((err) => toast(err.message, 'error')),
        );
        break;
      }
      case 'adm-page':
        ui.adm.page = Math.max(0, ui.adm.page + +val);
        render();
        break;
      case 'adm-erp-retry':
        el.disabled = true;
        loadSnapshot()
          .then(() => {
            render();
            toast('ERP data refreshed');
          })
          .catch((err) => {
            erpRefreshError = (err && err.message) || 'unknown error';
            if (!DB) dbError = erpRefreshError;
            render();
            toast('Couldn’t load the ERP data: ' + erpRefreshError, 'error');
          });
        break;
      case 'adm-try-chat':
        ui.mode = 'ask';
        ui.draft.home = val;
        go('new');
        focusComposerSoon();
        break;
      case 'adm-export-audit': {
        // The same events the table shows (search and action filter applied).
        const rows = auditRows();
        // A cell starting with = + - @ or a tab / carriage return would run as a formula in a
        // spreadsheet: an apostrophe in front keeps it as text.
        const cell = (c) => {
          const text = String(c == null ? '' : c);
          return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"';
        };
        saveFile(
          'audit-log.csv',
          'Time,Actor,Role,Action,Detail\n' +
            rows.map((a) => [new Date(a.ts).toISOString(), a.actor, a.role, a.action, a.detail].map(cell).join(',')).join('\n'),
          'Audit log exported (' + plural(rows.length, 'event') + ')',
        );
        break;
      }
      case 'adm-export-sql':
        if (!DB) {
          toast(
            snapshotLoading
              ? 'The ERP data is still loading. Try again in a moment.'
              : 'The ERP data couldn’t be loaded, so there is nothing to export' + (dbError ? ': ' + dbError : '.'),
            'error',
          );
          break;
        }
        saveFile('erp_copilot_export.sql', sqlDump(), 'ERP data exported as SQL');
        audit('db_exported', 'ERP data exported as SQL (' + plural(erpRecordCount(), 'record') + ')');
        break;
      case 'adm-restore-db':
        confirmBox(
          'Restore sample ERP data?',
          'Every company, invoice and financial record returns to the original sample data. Changes made through Chat will be lost.',
          'Restore database',
          true,
          () => {
            DB = seedDb();
            saveDb();
            audit('db_restored', 'Sample database restored');
            save();
            render();
            toast('Sample database restored');
          },
        );
        break;
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.action === 'adm-policy') {
      state.policy[t.dataset.value] = t.checked;
      audit('policy_changed', t.dataset.value + ' = ' + (t.checked ? 'on' : 'off'));
      save();
      render();
      toast('Permissions updated');
      return;
    }
    if (t.id === 'adm-urole') {
      ui.adm.urole = t.value;
      render();
    }
    if (t.id === 'adm-ustatus') {
      ui.adm.ustatus = t.value;
      render();
    }
    if (t.id === 'adm-aaction') {
      ui.adm.aaction = t.value;
      render();
    }
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'adm-uq') {
      ui.adm.uq = t.value;
      render();
    } else if (t.id === 'adm-dq') {
      ui.adm.dq = t.value;
      ui.adm.page = 0;
      render();
    } else if (t.id === 'adm-aq') {
      ui.adm.aq = t.value;
      render();
    }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target,
      kind = f.dataset.form;
    if (kind === 'auth-email') {
      e.preventDefault();
      const L = ui.login;
      const email = f.elements.email.value.trim();
      L.email = email;
      L.errors = {};
      L.banner = '';
      if (!email) L.errors.email = 'Email is required';
      else if (!EMAIL_RE.test(email)) L.errors.email = 'Enter a valid email address';
      else {
        const u = userByEmail(email);
        if (!u) L.errors.email = 'We couldn’t find an account with that email.';
        else if (u.provider !== 'email')
          L.errors.email =
            'This account signs in with ' + cap1(u.provider) + '. Use Continue with ' + cap1(u.provider) + '.';
        else L.step = 'password';
      }
      render();
      if (L.step === 'password')
        setTimeout(() => {
          const p = $('#login-password');
          if (p) p.focus();
        }, 0);
      else focusInvalid();
      return;
    }
    if (kind === 'auth-pw') {
      e.preventDefault();
      const L = ui.login;
      if (L.loading || L.lockUntil > now()) return;
      const pw = f.elements.password.value;
      L.remember = f.elements.remember.checked;
      L.errors = {};
      L.banner = '';
      if (!pw) {
        L.errors.password = 'Password is required';
        render();
        focusInvalid();
        return;
      }
      const u = userByEmail(L.email);
      L.loading = true;
      render();
      setTimeout(() => {
        L.loading = false;
        if (u && u.password === pw) {
          doLogin(u, 'email');
          return;
        }
        L.attempts = (L.attempts || 0) + 1;
        audit('login_failed', L.email, null);
        save();
        if (L.attempts >= 5) L.lockUntil = now() + 30000;
        else
          L.banner =
            'Incorrect password.' +
            (L.attempts >= 3 ? ' ' + plural(5 - L.attempts, 'attempt') + ' left before a 30-second lockout.' : '');
        render();
        const pp = $('#login-password');
        if (pp) pp.focus();
      }, 600);
      return;
    }
    if (kind === 'x-user') {
      e.preventDefault();
      const m = ui.modal;
      const id = f.dataset.id;
      const ex = id ? state.users.find((x) => x.id === id) : null;
      const v = {
        name: f.elements.name.value.trim(),
        email: f.elements.email.value.trim(),
        role: f.elements.role.value,
        provider: ex ? ex.provider : 'email',
        password: f.elements.password ? f.elements.password.value : '',
      };
      const errs = {};
      if (!v.name) errs.name = 'Full name is required';
      else if (v.name.length < 2) errs.name = 'Name must be at least 2 characters';
      if (!v.email) errs.email = 'Email is required';
      else if (!EMAIL_RE.test(v.email)) errs.email = 'Enter a valid email address';
      else if (state.users.some((x) => x.id !== id && x.email.toLowerCase() === v.email.toLowerCase()))
        errs.email = 'A user with this email already exists';
      if (!id) {
        if (!v.password) errs.password = 'Password is required for email sign-in';
        else if (
          v.password.length < 10 ||
          utf8Length(v.password) > 72 ||
          !/[a-z]/i.test(v.password) ||
          !/\d/.test(v.password)
        )
          errs.password = 'Use 10 to 72 bytes with a letter and a number';
      }
      if (ex && ex.role === 'admin' && v.role !== 'admin') {
        if (ex.id === session.userId) errs.role = 'You can’t remove your own admin role';
        else if (state.users.filter((x) => x.role === 'admin').length <= 1)
          errs.role = 'You can’t remove the last admin';
      }
      if (Object.keys(errs).length) {
        m.values = v;
        m.errors = errs;
        renderModal();
        return;
      }
      if (ex) {
        const roleChanged = ex.role !== v.role;
        ex.name = v.name;
        ex.role = v.role;
        audit(roleChanged ? 'role_changed' : 'user_updated', ex.email + (roleChanged ? ' → ' + v.role : ''));
      } else {
        state.users.push({
          id: uid('u'),
          name: v.name,
          email: v.email,
          password: v.password,
          role: v.role,
          provider: v.provider,
          status: 'active',
          createdAt: now(),
          lastLogin: null,
        });
        audit('user_created', v.email + ' (' + v.role + ')');
      }
      save();
      closeModal();
      render();
      toast(ex ? 'User updated' : 'User added');
      return;
    }
    if (kind === 'profile') {
      setTimeout(() => {
        const u = me();
        if (u && !ui.profileErr && u.name !== state.settings.displayName) {
          u.name = state.settings.displayName;
          save();
        }
      }, 0);
    }
  });

  /* =================== Server API integration (Express + MongoDB) ===================
   Everything above this section is the original app. The functions below replace
   the browser-only versions so that sign-in, users, permissions, the audit log and
   the ERP database all live on the server. */
  state.users = [];
  state.audit = [];
  // Errors from the last admin data load ('' = loaded), and when it ran.
  var adminLoad = { users: '', audit: '', at: 0, auditTotal: 0 };

  // Keep server-owned data when "Reset demo data" rebuilds the local workspace.
  function freshState() {
    return {
      v: 2,
      settings: defaultSettings(),
      agents: seedAgents().map((a) => Object.assign(a, { ownerId: 'u-admin' })),
      docs: seedDocs(),
      chats: [],
      prompts: seedPrompts(),
      schedules: seedSchedules(),
      checklists: {},
      usage: { questions: 0, liveCalls: 0 },
      users: state ? state.users : [],
      audit: state ? state.audit : [],
      policy: state ? state.policy : { allowLive: true, allowUploads: true, allowAgentCreate: true },
    };
  }

  /* ---------- HTTP helper ---------- */
  /* ---------- Nova Live through the server (/api/ai) when not running inside claude.ai ---------- */
  function aiError(code, text) {
    const err = new Error('Nova Live failed: ' + (code || 'error'));
    err.code = code || 'upstream_error';
    if (text) err.text = text;
    return err;
  }
  async function aiFetch(body, signal) {
    let res;
    try {
      res = await fetch('/api/ai/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((session && session.token) || '') },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      throw aiError(e && e.name === 'AbortError' ? 'aborted' : 'network');
    }
    if (!res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch (e) {}
      if (res.status === 401) sessionExpired();
      throw aiError((data && data.error) || (res.status === 429 ? 'rate_limited' : 'http_' + res.status));
    }
    return res;
  }
  // Same call shape as window.claude's sample capability: sample(prompt, opts) and sample.json(prompt, opts).
  async function serverSample(prompt, opts) {
    opts = opts || {};
    const res = await aiFetch({ prompt, tier: opts.modelTier, web: !!opts.web }, opts.signal);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '',
      text = '',
      sources = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, nl).trim();
        buffered = buffered.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.error) throw aiError(msg.error, msg.text || text);
        if (msg.tool && opts.onTool) opts.onTool(msg.tool);
        if (typeof msg.t === 'string') {
          text = msg.t;
          if (opts.onText) opts.onText({ text });
        }
        if (msg.done) {
          text = msg.text || text;
          sources = msg.sources || [];
        }
      }
    }
    return { text, sources };
  }
  serverSample.json = async (prompt, opts) => {
    opts = opts || {};
    const res = await aiFetch({ prompt, tier: opts.modelTier, json: true }, opts.signal);
    return res.json();
  };
  async function loadServerAi() {
    if (window.claude && typeof window.claude.use === 'function') return; // claude.ai provides its own
    caps.sample = null;
    aiWeb = false;
    if (!session || !session.token) return;
    try {
      const status = await api('/api/ai/status');
      if (status.enabled) caps.sample = serverSample;
      aiWeb = !!(status.enabled && status.webSearch);
    } catch (e) {}
    if (state.settings.defaultModel === 'live' && caps.sample) ui.model = 'live';
    if (!caps.sample && ui.model === 'live') ui.model = 'local';
  }

  async function api(path, opts) {
    opts = opts || {};
    const headers = { 'Content-Type': 'application/json' };
    if (session && session.token) headers.Authorization = 'Bearer ' + session.token;
    let res;
    try {
      res = await fetch(path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e) {
      const err = new Error('Can’t reach the server. Check that it’s running and try again.');
      err.code = 'network';
      throw err;
    }
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!res.ok) {
      const err = new Error((data && data.message) || 'Request failed (' + res.status + ')');
      err.status = res.status;
      err.code = data && data.error;
      err.data = data || {};
      if (res.status === 401 && session && path !== '/api/auth/login') sessionExpired();
      throw err;
    }
    return data;
  }
  function sessionExpired() {
    session = null;
    saveSession();
    state.users = [];
    state.audit = [];
    DB = null;
    setTimeout(() => {
      go('login');
      toast('Your session has expired. Sign in again.', 'error');
    }, 0);
  }

  /* ---------- Database: snapshot from MongoDB into the in-browser SQL engine ---------- */
  // Loads the SQL engine once. Boot starts it without waiting, so it downloads while sign-in runs;
  // loadSnapshot waits for it.
  let sqlInit = null;
  // True while the ERP snapshot is still loading after sign-in (pages show "—" rather than an error).
  var snapshotLoading = false;
  // Loads the SQL engine script (about 1.3 MB) in the background, so the app starts without waiting for it.
  function loadSqlEngine() {
    if (typeof window.initSqlJs === 'function') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/sql-asm.js';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('it couldn’t be downloaded'));
      document.head.appendChild(s);
    });
  }
  function initDb() {
    if (!sqlInit)
      sqlInit = (async () => {
        try {
          await loadSqlEngine();
          SQL = await window.initSqlJs();
        } catch (e) {
          dbError = 'The SQL engine failed to load: ' + ((e && e.message) || e);
        }
      })();
    return sqlInit;
  }
  function saveDb() {
    /* MongoDB is the source of truth; nothing to store locally. */
  }
  async function loadSnapshot() {
    // Admins load the full ERP data; users get the read-only copy that Chat answers from.
    const [s] = await Promise.all([api(isAdmin() ? '/api/data/snapshot' : '/api/data/chat-data'), initDb()]);
    if (!SQL) throw new Error(dbError || 'The SQL engine failed to load.');
    const d = new SQL.Database();
    d.exec(s.schema);
    d.exec('BEGIN');
    for (const t of Object.keys(s.tables)) {
      const info = d.exec('PRAGMA table_info(' + t + ')')[0];
      if (!info) continue;
      const cols = info.values.map((c) => c[1]);
      const st = d.prepare(
        'INSERT INTO ' + t + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')',
      );
      for (const doc of s.tables[t]) st.run(cols.map((c) => (doc[c] === undefined ? null : doc[c])));
      st.free();
    }
    d.exec('COMMIT');
    d.run('PRAGMA foreign_keys=ON;');
    if (DB)
      try {
        DB.close();
      } catch (e) {}
    DB = d;
    dbError = '';
    erpRefreshError = '';
  }
  // Users and the audit log load separately, so one failing doesn't blank the other. The dashboard
  // shows these messages instead of zeros.
  async function refreshAdminData() {
    if (!isAdmin()) return;
    const [u, a] = await Promise.allSettled([api('/api/users'), api('/api/admin/audit')]);
    if (u.status === 'fulfilled') {
      state.users = u.value.users;
      adminLoad.users = '';
    } else adminLoad.users = u.reason.message;
    if (a.status === 'fulfilled') {
      state.audit = a.value.audit;
      // The server sends the latest events only; `total` is how many the log holds.
      adminLoad.auditTotal = Math.max(Number(a.value.total) || 0, state.audit.length);
      adminLoad.audit = '';
    } else adminLoad.audit = a.reason.message;
    adminLoad.at = now();
    if (adminLoad.users || adminLoad.audit) toast(adminLoad.users || adminLoad.audit, 'error');
  }
  // Puts a user returned by the server into the list (replacing the old copy, or adding a new one).
  function applyUserUpdate(user) {
    if (!user || !user.id) return;
    const i = state.users.findIndex((x) => x.id === user.id);
    if (i >= 0) state.users[i] = Object.assign({}, state.users[i], user);
    else state.users.push(user);
  }
  // A user action failed. If the user no longer exists (deleted elsewhere), drop the row and reload the list.
  function userActionFailed(err, id) {
    if (err && err.status === 404) {
      state.users = state.users.filter((x) => x.id !== id);
      render();
      toast('This user no longer exists. The list has been refreshed.', 'error');
      refreshAdminData().then(() => render());
      return;
    }
    render();
    toast((err && err.message) || 'Something went wrong.', 'error');
  }
  // Chats are stored in this browser. Tell the server how many this user has, so the admin Users
  // list shows the right number for everyone. Sent only when the number changes.
  let chatCountSent = null,
    chatCountTimer = 0;
  function reportChatCount() {
    if (!session || !session.token || !session.userId) return;
    clearTimeout(chatCountTimer);
    chatCountTimer = setTimeout(() => {
      if (!session || !session.token) return;
      const count = state.chats.filter((c) => c.ownerId === session.userId && !c.temp).length;
      const key = session.userId + ':' + count;
      if (key === chatCountSent) return;
      chatCountSent = key;
      api('/api/auth/me/chat-count', { method: 'PUT', body: { count } })
        .then(() => {
          const me = state.users.find((x) => x.id === session.userId);
          if (me) me.chats = count;
        })
        .catch(() => {
          chatCountSent = null;
        });
    }, 800);
  }
  // Keep Tab and Shift+Tab inside an open dialog.
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab') return;
      const dlg = document.querySelector('#modal-root [role="dialog"]');
      if (!dlg) return;
      const items = Array.from(
        dlg.querySelectorAll(
          'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ).filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0],
        last = items[items.length - 1],
        active = document.activeElement;
      if (!dlg.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    },
    true,
  );
  const saveBeforeChatCount = save;
  save = function () {
    const r = saveBeforeChatCount.apply(this, arguments);
    reportChatCount();
    return r;
  };

  /* ---------- Keep open tabs in step ----------
     Agents, documents and chats are kept in this browser's storage, which every tab shares.
     When another tab changes them (for example an admin deletes an agent), read them again so this
     tab never opens, answers as, or deletes an agent that no longer exists, and never writes the
     deleted agent back. Returns true when something changed. */
  function syncFromStorage() {
    let raw;
    try {
      raw = localStorage.getItem(STORE);
    } catch (e) {
      return false;
    }
    if (!raw || raw === storeRaw) return false;
    let s;
    try {
      s = JSON.parse(raw);
    } catch (e) {
      return false;
    }
    if (!s || s.v !== 2 || !Array.isArray(s.agents) || !Array.isArray(s.docs) || !Array.isArray(s.chats)) return false;
    storeRaw = raw;
    const ids = new Set(s.agents.map((a) => a.id));
    ui.goneAgents = ui.goneAgents || {};
    ui.goneChats = ui.goneChats || {};
    state.agents.forEach((a) => {
      if (!ids.has(a.id)) ui.goneAgents[a.id] = a.name;
    });
    // Chats whose agent was deleted: remember them, so opening one says why it's gone.
    state.chats.forEach((c) => {
      if (c.agentId && !ids.has(c.agentId)) ui.goneChats[c.id] = ui.goneAgents[c.agentId] || '';
    });
    // An answer being written for a deleted agent stops here. Nothing is saved, so the deletion stays.
    const g = ui.gen;
    const genChat = g && getChat(g.chatId);
    if (g && genChat && genChat.agentId && !ids.has(genChat.agentId)) {
      clearTimeout(g.timer);
      clearInterval(g.timer);
      if (g.ctl)
        try {
          g.ctl.abort();
        } catch (e) {}
      const msg = genChat.messages.find((m) => m.id === g.msgId);
      if (msg) msg.status = 'stopped';
      ui.gen = null;
    }
    const keep = (c) => !c.agentId || ids.has(c.agentId);
    const chats = s.chats.filter((c) => !c.temp);
    // Keep this tab's own answer in progress, and its temporary chats, which aren't stored.
    const live = ui.gen && getChat(ui.gen.chatId);
    if (live && !live.temp && keep(live)) {
      const i = chats.findIndex((c) => c.id === live.id);
      if (i >= 0) chats[i] = live;
      else chats.push(live);
    }
    const cfg = ui.cfg;
    state.agents = s.agents;
    state.docs = s.docs;
    state.chats = chats.concat(state.chats.filter((c) => c.temp && keep(c)));
    if (Array.isArray(s.prompts)) state.prompts = s.prompts;
    if (Array.isArray(s.schedules)) state.schedules = s.schedules;
    if (s.checklists && typeof s.checklists === 'object') state.checklists = s.checklists;
    if (s.pins && typeof s.pins === 'object') state.pins = s.pins;
    resetUiRefs();
    // Don't throw away an agent's settings being edited unless that agent is gone.
    if (cfg && getAgent(cfg.id)) ui.cfg = cfg;
    return true;
  }
  function agentGoneText(name) {
    return (name ? '“' + name + '”' : 'This agent') + ' is no longer available. It was deleted by an admin.';
  }
  // Tell the user the agent they're using was deleted, and stop there.
  function agentGone(agentId, chatId) {
    ui.goneAgents = ui.goneAgents || {};
    ui.goneChats = ui.goneChats || {};
    const name = ui.goneAgents[agentId] || '';
    if (chatId) ui.goneChats[chatId] = name;
    toast(agentGoneText(name), 'error');
    render();
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE) return;
    // Still loading or signed out: take the new data anyway, so a later save can't write old agents back.
    if (!session || !dbReady) {
      syncFromStorage();
      return;
    }
    const wasChat = route.name === 'chat' ? getChat(route.id) : null;
    const wasAgent = route.name === 'agent' ? route.id : null;
    const homeAgent = route.name === 'new' && ui.mode === 'agent' ? ui.homeAgent : null;
    if (!syncFromStorage()) return;
    if (wasChat && wasChat.agentId && !getAgent(wasChat.agentId)) {
      // This user's open chat belongs to an agent that was just deleted.
      ui.modal = null;
      agentGone(wasChat.agentId, wasChat.id);
      return;
    }
    if (homeAgent && !getAgent(homeAgent)) {
      agentGone(homeAgent, null);
      return;
    }
    if (wasAgent && !getAgent(wasAgent)) ui.modal = null;
    render();
  });
  /* ---------- Configuration tab: warn before leaving with unsaved changes ---------- */
  // True when the Configuration form on screen differs from the saved agent.
  function configDirty() {
    const form = document.querySelector('form[data-form="agent-config"]');
    const a = form && getAgent(form.dataset.id);
    if (!a) return false;
    const v = readAgentForm(form, a);
    const str = (x) => String(x == null ? '' : x).trim();
    if (['name', 'client', 'source', 'target', 'description', 'instructions', 'color', 'tone'].some((k) => str(v[k]) !== str(a[k])))
      return true;
    if (+v.creativity !== +a.creativity) return true;
    if (['kbOnly', 'citations', 'followups'].some((k) => !!v[k] !== !!a[k])) return true;
    const st = (l) => (l || []).map(str).filter(Boolean).join('\n');
    return st(v.starters) !== st(a.starters);
  }
  // Admin > Agents > Open: check the session with the server before showing the agent's data.
  document.addEventListener(
    'click',
    (e) => {
      const link = e.target.closest && e.target.closest('[data-testid="adm-btn-open-agent"]');
      if (!link || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const to = (link.getAttribute('href') || '').replace(/^#/, '');
      verifySession('The agent wasn’t opened.').then((ok) => {
        if (ok && to) go(to);
      });
    },
    true,
  );
  // Coming back to a tab: make sure it shows what other tabs changed meanwhile.
  window.addEventListener('focus', () => {
    if (session && dbReady && syncFromStorage()) render();
  });
  async function loadSnapshotSafely() {
    try {
      await loadSnapshot();
    } catch (e) {
      if (DB)
        try {
          DB.close();
        } catch (x) {}
      DB = null;
      dbError = e.message;
    }
  }
  async function afterAuth(r) {
    state.policy = r.policy || state.policy;
    state.users = [r.user];
    session.userId = r.user.id;
    state.settings.displayName = r.user.name;
    // Independent requests: run them together instead of one after another.
    // The admin Users, Agents, Audit log and Settings tabs don't use ERP data, so they open as soon as
    // the user list is in; the ERP snapshot keeps loading in the background and the page refreshes after.
    const admin = r.user.role === 'admin';
    const erpLater = admin && /^#admin-(users|agents|audit|settings)\b/.test(location.hash);
    snapshotLoading = true;
    const snap = loadSnapshotSafely().then(() => {
      snapshotLoading = false;
      if (erpLater && dbReady && session) render();
    });
    await Promise.all([admin ? refreshAdminData() : null, erpLater ? null : snap, loadServerAi()]);
    chatCountSent = null;
    reportChatCount();
  }
  async function boot() {
    initDb(); // not awaited: the engine downloads while the session is checked
    // The sign-in providers are only needed on the sign-in page: load them alongside the session check
    // instead of before it (one round trip less on every reload).
    // Keep the defaults if the server can't be reached; the buttons report errors themselves.
    const providers = api('/api/auth/providers')
      .then((p) => Object.assign(authProviders, p))
      .catch(() => {});
    if (await handleOAuthReturn()) {
      // OAuth callback processing sets either the enrolled account or an error state.
    } else if (session && session.token) {
      // Only a 401 or 403 means the session is over. A busy, restarting or unreachable server
      // (429, 5xx, network error) must not sign the user out: wait and try again.
      const waits = [1000, 2000, 3000, 5000, 8000, 10000, 10000, 10000, 10000];
      let user = null;
      for (let attempt = 0; session && session.token; attempt++) {
        try {
          user = await api('/api/auth/me');
          break;
        } catch (e) {
          if (e.status === 401 || e.status === 403) break;
          if (attempt >= waits.length) {
            bootError = (e && e.message) || 'The server didn’t respond.';
            break;
          }
          await new Promise((res) => setTimeout(res, waits[attempt]));
        }
      }
      if (user) {
        try {
          await afterAuth(user);
        } catch (e) {
          // Signed in; a part of the start-up data failed and each page reports its own errors.
        }
      } else if (!bootError) {
        session = null;
        saveSession();
        state.users = [];
      }
    } else session = null;
    if (!session) await providers;
    dbReady = true;
    render();
    loadCaps();
  }
  // Set when the server couldn't be reached at start-up; the session is kept.
  var bootError = '';
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('[data-testid="btn-retry-connect"]')) location.reload();
  });
  async function handleOAuthReturn() {
    const params = new URLSearchParams(location.search);
    if (params.get('oauth') !== 'complete' && params.has('oauth_error')) {
      const errors = {
        cancelled: 'Sign-in was cancelled.',
        invalid_state: 'The sign-in request expired. Please try again.',
        suspended: 'This account is suspended. Contact an administrator.',
        failed: 'Sign-in could not be completed. Please try again.',
      };
      ui.login.banner = errors[params.get('oauth_error')] || errors.failed;
      history.replaceState(null, '', location.pathname + location.hash);
      return true;
    }
    if (params.get('oauth') !== 'complete') return false;
    history.replaceState(null, '', location.pathname + location.hash);
    session = null;
    saveSession();
    state.users = [];
    state.audit = [];
    try {
      const pending = await api('/api/auth/oauth/pending');
      if (pending.type === 'login') {
        await finishLogin(await api('/api/auth/oauth/exchange', { method: 'POST', body: {} }), pending.provider);
      } else if (pending.type === 'signup') {
        ui.login.oauthProfile = pending.profile;
        ui.login.step = 'oauth-signup';
      } else {
        throw new Error('The sign-in response was not recognized. Please try again.');
      }
    } catch (error) {
      ui.login.banner = error.message;
      ui.login.step = 'email';
    }
    return true;
  }
  async function finishLogin(r, via) {
    session = {
      userId: r.user.id,
      email: r.user.email,
      token: r.token,
      remember: ui.login.remember !== false,
      provider: via,
      at: now(),
    };
    saveSession();
    dbReady = false;
    render();
    await afterAuth(r);
    dbReady = true;
    if (!isAdmin() && !state.policy.allowLive) ui.model = 'local';
    ui.mode = 'ask';
    ui.chatFilter = 'all';
    ui.login = {
      email: '',
      remember: true,
      errors: {},
      banner: '',
      loading: false,
      showPw: false,
      attempts: 0,
      lockUntil: 0,
      capsOn: false,
      step: 'email',
    };
    save();
    go(r.user.role === 'admin' ? 'admin' : 'new');
    toast('Signed in as ' + r.user.name + ' (' + (r.user.role === 'admin' ? 'Admin' : 'User') + ')');
  }
  // Events the browser reports to the server's audit log. The server records sign-in, users, ERP
  // records, settings and restores itself.
  var SERVER_EVENTS = [
    'agent_created',
    'agent_updated',
    'agent_deleted',
    'doc_uploaded',
    'doc_added',
    'db_exported',
    'briefing_generated',
  ];
  function audit(action, detail) {
    const u = me();
    if (adminLoad.auditTotal) adminLoad.auditTotal++;
    state.audit.unshift({
      id: uid('l'),
      ts: now(),
      actor: u ? u.email : 'unknown',
      role: u ? u.role : '-',
      action,
      detail: detail || '',
    });
    // Sign-out is reported by the logout handler, which waits for the server to end the session.
    if (session && session.token && SERVER_EVENTS.includes(action)) {
      api('/api/auth/event', { method: 'POST', body: { action, detail } }).catch(() => {});
    }
  }
  // Ends the session on the server before the page shows the sign-in screen, so the old token is
  // already rejected by then. keepalive lets the request finish even if the tab is closing.
  async function endServerSession() {
    const token = session && session.token;
    if (!token) return;
    try {
      await Promise.race([
        fetch('/api/auth/event', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ action: 'logout', detail: 'Signed out' }),
        }),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    } catch (e) {
      // Offline: the token still expires on its own.
    }
  }
  /* ---------- Admin-confirmed database changes ---------- */
  async function confirmWrite(id) {
    const f = findMsg(id);
    if (!f || !f.msg.pending || f.msg.pending.status !== 'pending') return;
    const p = f.msg.pending;
    if (!isAdmin()) {
      toast('Only admins can change the database.', 'error');
      return;
    }
    const pk = {};
    TABLES.forEach((t) => {
      const c = dbq('PRAGMA table_info(' + t + ')').rows.find((r) => r[5] === 1);
      pk[t] = c ? c[1] : null;
    });
    const idsOf = (t) => new Set(dbq('SELECT ' + pk[t] + ' FROM ' + t).rows.map((r) => r[0]));
    const rowsOf = (t) => {
      const r = dbq('SELECT * FROM ' + t);
      const m = new Map();
      const k = r.cols.indexOf(pk[t]);
      r.rows.forEach((row) => m.set(row[k], JSON.stringify(Object.fromEntries(r.cols.map((c, i) => [c, row[i]])))));
      return m;
    };
    const before = {};
    TABLES.forEach((t) => (before[t] = idsOf(t)));
    const targetBefore = rowsOf(p.table);
    p.status = 'saving';
    render();
    let changed = 0;
    try {
      DB.run('PRAGMA foreign_keys=ON;');
      DB.exec('BEGIN');
      DB.run(p.sql, p.params);
      changed = DB.getRowsModified();
      const deletes = {},
        upserts = {};
      TABLES.forEach((t) => {
        const after = idsOf(t);
        const gone = [...before[t]].filter((x) => !after.has(x));
        if (gone.length) deletes[t] = gone;
      });
      const targetAfter = rowsOf(p.table);
      targetAfter.forEach((json, k) => {
        if (targetBefore.get(k) !== json) (upserts[p.table] = upserts[p.table] || []).push(JSON.parse(json));
      });
      await api('/api/data/changes', {
        method: 'POST',
        body: {
          verb: p.verb,
          table: p.table,
          summary: p.summary.replace(/\*\*/g, ''),
          sql: fillSql(p.sql, p.params),
          deletes,
          upserts,
        },
      });
      DB.exec('COMMIT');
      p.status = 'done';
      p.changed = changed;
      toast((p.verb === 'delete' ? 'Deleted ' : 'Updated ') + plural(changed, 'row'));
    } catch (err) {
      try {
        DB.exec('ROLLBACK');
      } catch (e) {}
      p.status = 'error';
      p.error = 'The change wasn’t saved: ' + err.message;
    }
    save();
    await refreshAdminData();
    render();
  }

  /* ---------- Event handlers that call the API (run before the original handlers) ---------- */
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('[data-action]');
      if (!el || el.disabled) return;
      const a = el.dataset.action,
        id = el.dataset.id,
        val = el.dataset.value;
      const take = () => {
        e.stopImmediatePropagation();
        e.preventDefault();
      };
      switch (a) {
        case 'logout':
          take();
          if (ui.loggingOut) break;
          ui.loggingOut = true;
          stopGen();
          endServerSession().then(() => {
            ui.loggingOut = false;
            session = null;
            saveSession();
            state.users = [];
            state.audit = [];
            adminLoad = { users: '', audit: '', at: 0 };
            if (DB)
              try {
                DB.close();
              } catch (x) {}
            DB = null;
            ui.login = {
              email: '',
              remember: true,
              errors: {},
              banner: '',
              loading: false,
              showPw: false,
              attempts: 0,
              lockUntil: 0,
              capsOn: false,
              step: 'email',
            };
            ui.modal = null;
            go('login');
            toast('Signed out');
          });
          break;
        case 'adm-retry-load':
          take();
          if (el.disabled) break;
          el.disabled = true;
          Promise.all([refreshAdminData(), loadSnapshotSafely()]).then(() => {
            render();
            if (!adminLoad.users && !adminLoad.audit && DB) toast('Dashboard data loaded');
          });
          break;
        case 'adm-try-chat':
          // Not taken: the original handler opens the chat. Reload the data first so the briefing
          // and worklists reflect the latest changes, including ones made by other admins.
          // If the reload fails, the data already loaded is kept.
          if (SQL && session && session.token) loadSnapshot().catch(() => {});
          break;
        case 'sso':
          take();
          api('/api/auth/oauth/' + encodeURIComponent(val) + '/start')
            .then((r) => {
              location.assign(r.authorizationUrl);
            })
            .catch((err) => toast(err.message, 'error'));
          break;
        case 'confirm-write':
          take();
          confirmWrite(id);
          break;
        case 'adm-toggle-user': {
          take();
          const u = state.users.find((x) => x.id === id);
          if (!u || el.disabled) break;
          el.disabled = true;
          api('/api/users/' + id, { method: 'PATCH', body: { status: u.status === 'active' ? 'suspended' : 'active' } })
            .then(async (r) => {
              // Show the new status at once; the list filters are re-applied on render.
              applyUserUpdate(r.user);
              render();
              toast(r.user.name + (r.user.status === 'active' ? ' activated' : ' suspended'));
              await refreshAdminData();
              render();
            })
            .catch((err) => userActionFailed(err, id));
          break;
        }
        case 'adm-reset-pw': {
          take();
          const u = state.users.find((x) => x.id === id);
          if (!u) break;
          confirmBox(
            'Reset password?',
            '“' + u.name + '” will need to sign in with a temporary password.',
            'Reset password',
            false,
            () =>
              api('/api/users/' + id + '/reset-password', { method: 'POST' })
                .then(async (r) => {
                  await refreshAdminData();
                  render();
                  toast('Temporary password for ' + u.email + ': ' + r.temporaryPassword);
                })
                .catch((err) => userActionFailed(err, id)),
          );
          break;
        }
        case 'adm-delete-user': {
          take();
          const u = state.users.find((x) => x.id === id);
          if (!u) break;
          if (u.id === session.userId) {
            toast('You can’t delete your own account.', 'error');
            break;
          }
          confirmBox(
            'Delete user?',
            '“' +
              u.name +
              '” (' +
              u.email +
              ') will be deleted. Chats they made in this browser are removed and their agents move to you.',
            'Delete user',
            true,
            () =>
              api('/api/users/' + id, { method: 'DELETE' })
                .then(async () => {
                  state.chats = state.chats.filter((c) => c.ownerId !== id);
                  state.agents.forEach((ag) => {
                    if (ag.ownerId === id) ag.ownerId = session.userId;
                  });
                  save();
                  state.users = state.users.filter((x) => x.id !== id);
                  render();
                  toast('User deleted');
                  await refreshAdminData();
                  render();
                })
                .catch((err) => userActionFailed(err, id)),
          );
          break;
        }
        case 'adm-restore-db':
          take();
          if (erpRestoring) break;
          confirmBox(
            'Restore sample ERP data?',
            'Every company, invoice and financial record in MongoDB returns to the original sample data for all users. Records added since are deleted. Changes made through Chat will be lost.',
            'Restore database',
            true,
            () => {
              // One restore at a time; the button shows it is working until the server answers.
              if (erpRestoring) return;
              erpRestoring = true;
              render();
              api('/api/admin/restore-db', { method: 'POST' })
                .then(async () => {
                  erpRestoring = false;
                  await loadSnapshot();
                  await refreshAdminData();
                  render();
                  toast('Sample database restored');
                })
                .catch((err) => toast(err.message, 'error'))
                .finally(() => {
                  if (!erpRestoring) return;
                  erpRestoring = false;
                  render();
                });
            },
          );
          break;
      }
    },
    true,
  );

  document.addEventListener(
    'change',
    (e) => {
      const t = e.target;
      if (t.dataset.action !== 'adm-policy') return;
      e.stopImmediatePropagation();
      const k = t.dataset.value,
        v = t.checked;
      api('/api/admin/policy', { method: 'PUT', body: { [k]: v } })
        .then(async (r) => {
          state.policy = r.policy;
          save();
          await refreshAdminData();
          render();
          toast('Permissions updated');
        })
        .catch((err) => {
          t.checked = !v;
          toast(err.message, 'error');
        });
    },
    true,
  );

  document.addEventListener(
    'submit',
    (e) => {
      const f = e.target,
        kind = f.dataset.form;
      if (!['auth-email', 'auth-pw', 'oauth-signup', 'x-user', 'x-erp-record'].includes(kind)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const L = ui.login;

      if (kind === 'x-erp-record') {
        const m = ui.modal;
        // A double-click (or Enter while saving) must not send the record twice.
        if (m.saving) return;
        m.saving = true;
        const saveButton = f.querySelector('[data-testid="adm-btn-save-record"]');
        if (saveButton) {
          saveButton.disabled = true;
          saveButton.textContent = 'Saving…';
        }
        const record = {};
        Array.from(f.elements).forEach((field) => {
          if (field.name) record[field.name] = field.value;
        });
        m.values = record;
        m.errors = {};
        m.banner = '';
        api('/api/data/records', { method: 'POST', body: { table: f.dataset.table, record } })
          .then(async () => {
            closeModal();
            try {
              await loadSnapshot();
              await refreshAdminData();
              render();
              toast('Record saved to MongoDB');
            } catch (err) {
              render();
              toast('Record was saved, but ERP data could not be refreshed: ' + err.message, 'error');
            }
          })
          .catch((err) => {
            m.saving = false;
            m.errors = (err.data && err.data.fields) || {};
            m.banner = err.message;
            renderModal();
          });
        return;
      }

      if (kind === 'auth-email') {
        const email = f.elements.email.value.trim();
        L.email = email;
        L.errors = {};
        L.banner = '';
        if (!email) {
          L.errors.email = 'Email is required';
          render();
          focusInvalid();
          return;
        }
        if (!EMAIL_RE.test(email)) {
          L.errors.email = 'Enter a valid email address';
          render();
          focusInvalid();
          return;
        }
        // Always continue to the password step without asking the server whether the account exists,
        // so the page never reveals which email addresses are registered. A wrong email and a wrong
        // password then get the same message.
        L.step = 'password';
        state.users = [{ id: 'pending', name: email.split('@')[0], email, provider: 'email' }];
        render();
        setTimeout(() => {
          const p = $('#login-password');
          if (p) p.focus();
        }, 0);
        return;
      }

      if (kind === 'auth-pw') {
        if (L.loading || L.lockUntil > now()) return;
        const pw = f.elements.password.value;
        L.remember = f.elements.remember.checked;
        L.errors = {};
        L.banner = '';
        if (!pw) {
          L.errors.password = 'Password is required';
          render();
          focusInvalid();
          return;
        }
        L.loading = true;
        render();
        api('/api/auth/login', { method: 'POST', body: { email: L.email, password: pw } })
          .then((r) => {
            L.loading = false;
            finishLogin(r, 'Email');
          })
          .catch((err) => {
            L.loading = false;
            if (err.code === 'locked') L.lockUntil = now() + (err.data.retryAfter || 30) * 1000;
            else if (err.code === 'invalid_credentials') {
              const left = err.data.remaining;
              L.banner =
                'Incorrect email or password.' +
                (left != null && left <= 2 ? ' ' + plural(left, 'attempt') + ' left before a 30-second lockout.' : '');
            } else L.banner = err.message;
            render();
            const pp = $('#login-password');
            if (pp) pp.focus();
          });
        return;
      }

      if (kind === 'oauth-signup') {
        const profile = L.oauthProfile;
        if (!profile || L.loading) return;
        const body = {
          name: f.elements.name.value.trim(),
          password: f.elements.password.value,
          confirmPassword: f.elements.confirmPassword.value,
        };
        profile.name = body.name;
        const fields = {};
        if (body.name.length < 2 || body.name.length > 60) fields.name = 'Name must be 2 to 60 characters';
        if (
          body.password.length < 10 ||
          utf8Length(body.password) > 72 ||
          !/[a-z]/i.test(body.password) ||
          !/\d/.test(body.password)
        ) {
          fields.password = 'Use 10 to 72 bytes with at least one letter and one number';
        }
        if (body.password !== body.confirmPassword) fields.confirmPassword = 'Passwords do not match';
        L.errors = fields;
        L.banner = '';
        if (Object.keys(fields).length) {
          render();
          return;
        }
        L.loading = true;
        render();
        api('/api/auth/oauth/complete', { method: 'POST', body })
          .then((r) => {
            L.loading = false;
            L.oauthProfile = null;
            finishLogin(r, profile.provider);
          })
          .catch((err) => {
            L.loading = false;
            if (err.code === 'validation' && err.data.fields) L.errors = err.data.fields;
            else L.banner = err.message;
            render();
          });
        return;
      }

      if (kind === 'x-user') {
        const m = ui.modal,
          id = f.dataset.id;
        // A second click or Enter while the first request is running does nothing.
        if (!m || m.saving) return;
        const body = {
          name: f.elements.name.value.trim(),
          email: f.elements.email.value.trim(),
          role: f.elements.role.value,
        };
        if (!id) {
          body.provider = 'email';
          body.password = f.elements.password ? f.elements.password.value : '';
        }
        let patch = null;
        if (id) {
          const cur = state.users.find((x) => x.id === id) || m.values || {};
          patch = {};
          if (body.name !== cur.name) patch.name = body.name;
          if (body.email.toLowerCase() !== String(cur.email || '').toLowerCase()) patch.email = body.email;
          if (body.role !== cur.role) patch.role = body.role;
          if (!Object.keys(patch).length) {
            closeModal();
            toast('No changes to save');
            return;
          }
        }
        const setSaving = (on) => {
          m.saving = on;
          const btn = f.querySelector('[data-testid="adm-btn-save-user"]');
          if (btn) {
            btn.disabled = on;
            btn.setAttribute('aria-busy', on ? 'true' : 'false');
            btn.textContent = on ? 'Saving…' : id ? 'Save changes' : 'Add user';
          }
        };
        setSaving(true);
        const req = id
          ? api('/api/users/' + id, { method: 'PATCH', body: patch })
          : api('/api/users', { method: 'POST', body });
        req
          .then(async (r) => {
            closeModal();
            if (r && r.user) applyUserUpdate(r.user);
            render();
            toast(id ? (r && r.changed === false ? 'No changes to save' : 'User updated') : 'User added');
            await refreshAdminData();
            render();
          })
          .catch((err) => {
            if (ui.modal !== m) return;
            m.saving = false;
            m.values = Object.assign({}, m.values, { name: body.name, email: body.email, role: body.role });
            if (err.code === 'validation' && err.data && err.data.fields) {
              m.errors = err.data.fields;
              renderModal();
            } else if (id && err.status === 404) {
              closeModal();
              userActionFailed(err, id);
            } else {
              renderModal();
              toast(err.message, 'error');
            }
          });
      }
    },
    true,
  );

  // Fresh data when opening the admin console or coming back to the tab.
  window.addEventListener('hashchange', () => {
    if (/^#admin/.test(location.hash) && isAdmin()) {
      // Sign-in has just loaded everything; don't fetch it a second time on the way to the dashboard.
      const fresh = now() - adminLoad.at < 5000 && !adminLoad.users && !adminLoad.audit;
      const jobs = fresh ? [] : [refreshAdminData()];
      if (location.hash === '#admin-database')
        jobs.push(
          loadSnapshot().catch((err) => {
            erpRefreshError = (err && err.message) || 'unknown error';
            if (!DB) dbError = erpRefreshError;
          }),
        );
      if (jobs.length)
        Promise.all(jobs).then(() => {
          if (route.name === 'admin') render();
        });
    }
  });
  // ERP Data views (card grid, a collection, a company) each get a browser history entry, so the
  // browser's Back button returns to the previous view instead of leaving ERP Data.
  function erpView() {
    const A = ui.adm;
    return { table: A.table, company: A.company || null, allCompanies: !!A.allCompanies };
  }
  function erpHistory() {
    if (location.hash === '#admin-database') history.pushState({ erp: erpView() }, '', '#admin-database');
  }
  window.addEventListener('popstate', (e) => {
    if (location.hash !== '#admin-database') return;
    const v = (e.state && e.state.erp) || { table: 'companies', company: null, allCompanies: false };
    Object.assign(ui.adm, v, { page: 0, dq: '' });
    if (route.name === 'admin') render();
  });
  // Arriving on ERP Data from another page: remember the view shown, for Back and Forward.
  window.addEventListener('hashchange', () => {
    if (location.hash === '#admin-database' && !(history.state && history.state.erp))
      history.replaceState({ erp: erpView() }, '', '#admin-database');
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session && session.token && SQL && !ui.gen) {
      loadSnapshot()
        .then(() => {
          if (route.name === 'admin') render();
        })
        .catch(() => {});
    }
  });

  /* =================== Self-service sign-up =================== */
  // Adds "Create an account" to the sign-in page. New accounts are saved in MongoDB with the User role.
  const baseViewLogin = viewLogin;
  viewLogin = function () {
    const L = ui.login;
    if (L.step === 'signup') return viewSignup();
    if (L.step === 'oauth-signup') return viewOAuthSignup();
    let html = baseViewLogin();
    if ((L.step || 'email') === 'email') {
      html = html.replace(
        '<button class="auth-ghost"',
        '<p class="auth-switch" data-testid="signup-prompt">New here? <button type="button" class="link-btn" data-action="show-signup" data-testid="link-create-account">Create an account</button></p><button class="auth-ghost"',
      );
    }
    return html;
  };

  function viewOAuthSignup() {
    const L = ui.login;
    const profile = L.oauthProfile || {};
    const e = L.errors || {};
    const field = (id, name, label, value, type) =>
      '<label class="lbl" for="' +
      id +
      '">' +
      label +
      '</label><input class="auth-inp' +
      (e[name] ? ' invalid' : '') +
      '" id="' +
      id +
      '" name="' +
      name +
      '" type="' +
      type +
      '" value="' +
      esc(value || '') +
      '" autocomplete="' +
      (name === 'name' ? 'name' : 'new-password') +
      '" data-testid="oauth-' +
      name +
      '">' +
      '<div class="err" data-testid="oauth-error-' +
      name +
      '">' +
      esc(e[name] || '') +
      '</div>';
    return (
      '<div class="auth" data-testid="page-oauth-signup"><header class="auth-top"><span class="brand-mini auth-brand">' +
      logoSvg() +
      'ERP Consultant Copilot</span></header><div class="auth-grid"><section class="auth-left">' +
      '<h1 class="auth-h">Finish creating your account</h1><p class="auth-sub">Verified by ' +
      esc(cap1(profile.provider)) +
      '. Choose a password to use this account with email sign-in too.</p><div class="auth-card">' +
      (L.banner
        ? '<div class="banner" role="alert" data-testid="oauth-signup-error">' + esc(L.banner) + '</div>'
        : '') +
      '<form data-form="oauth-signup" novalidate>' +
      field('oauth-name', 'name', 'Full name', profile.name, 'text') +
      '<label class="lbl" for="oauth-email">Verified email</label><input class="auth-inp" id="oauth-email" value="' +
      esc(profile.email) +
      '" readonly data-testid="oauth-email">' +
      field('oauth-password', 'password', 'Password', '', 'password') +
      field('oauth-confirm-password', 'confirmPassword', 'Confirm password', '', 'password') +
      '<button class="auth-primary" data-testid="btn-oauth-complete" ' +
      (L.loading ? 'disabled' : '') +
      '>' +
      (L.loading ? 'Creating account…' : 'Create account') +
      '</button></form></div></section><section class="auth-art" aria-hidden="true">' +
      authArt() +
      '</section></div></div>'
    );
  }

  function viewSignup() {
    const L = ui.login;
    const e = L.errors || {};
    const v = L.signup || {};
    const field = (id, name, type, label, placeholder, auto, value) =>
      '<label for="' +
      id +
      '" class="visually-hidden">' +
      label +
      '</label>' +
      '<input class="auth-inp' +
      (e[name] ? ' invalid' : '') +
      '" id="' +
      id +
      '" name="' +
      name +
      '" type="' +
      type +
      '" placeholder="' +
      placeholder +
      '" autocomplete="' +
      auto +
      '" value="' +
      esc(value || '') +
      '" aria-invalid="' +
      !!e[name] +
      '" data-testid="input-signup-' +
      name +
      '">' +
      '<div class="err" data-testid="error-signup-' +
      name +
      '">' +
      esc(e[name] || '') +
      '</div>';
    return (
      '<div class="auth" data-testid="page-signup"><header class="auth-top"><span class="brand-mini auth-brand">' +
      logoSvg() +
      'ERP Consultant Copilot</span></header><div class="auth-grid"><section class="auth-left">' +
      '<h1 class="auth-h" data-testid="page-title">Create your account</h1>' +
      '<p class="auth-sub">New accounts get the User role. An admin can change it later.</p>' +
      '<div class="auth-card" data-testid="signup-card">' +
      (L.banner
        ? '<div class="banner" role="alert" data-testid="signup-error-banner">' + esc(L.banner) + '</div>'
        : '') +
      '<form data-form="auth-signup" novalidate data-testid="signup-form">' +
      field('signup-name', 'name', 'text', 'Full name', 'Full name', 'name', v.name) +
      field('signup-email', 'email', 'email', 'Email', 'Work email', 'email', v.email) +
      field(
        'signup-password',
        'password',
        'password',
        'Password',
        'Password (10+ characters, a letter and a number)',
        'new-password',
        '',
      ) +
      field('signup-confirm', 'confirm', 'password', 'Confirm password', 'Confirm password', 'new-password', '') +
      '<button class="auth-primary" data-testid="btn-signup" ' +
      (L.loading ? 'disabled' : '') +
      '>' +
      (L.loading ? 'Creating account…' : 'Create account') +
      '</button></form></div>' +
      '<p class="auth-switch">Already have an account? <button type="button" class="link-btn" data-action="show-signin" data-testid="link-sign-in">Sign in</button></p>' +
      '</section><section class="auth-art" aria-hidden="true">' +
      authArt() +
      '</section></div></div>'
    );
  }

  function focusSignupError() {
    const x = $('.auth-inp.invalid');
    if (x) x.focus();
  }

  document.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('[data-action="show-signup"],[data-action="show-signin"]');
      if (!el) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const L = ui.login;
      L.errors = {};
      L.banner = '';
      L.loading = false;
      if (el.dataset.action === 'show-signup') {
        L.signup = { email: L.email || '' };
        L.step = 'signup';
      } else {
        L.step = 'email';
      }
      render();
      setTimeout(() => {
        const f = $(L.step === 'signup' ? '#signup-name' : '#login-email');
        if (f) f.focus();
      }, 0);
    },
    true,
  );

  document.addEventListener(
    'submit',
    (e) => {
      const f = e.target;
      if (f.dataset.form !== 'auth-signup') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const L = ui.login;
      if (L.loading) return;
      const v = {
        name: f.elements.name.value.trim(),
        email: f.elements.email.value.trim(),
        password: f.elements.password.value,
        confirm: f.elements.confirm.value,
      };
      const errs = {};
      if (!v.name) errs.name = 'Full name is required';
      else if (v.name.length < 2) errs.name = 'Name must be at least 2 characters';
      if (!v.email) errs.email = 'Email is required';
      else if (!EMAIL_RE.test(v.email)) errs.email = 'Enter a valid email address';
      if (!v.password) errs.password = 'Password is required';
      else if (
        v.password.length < 10 ||
        utf8Length(v.password) > 72 ||
        !/[a-z]/i.test(v.password) ||
        !/\d/.test(v.password)
      ) {
        errs.password = 'Use 10 to 72 bytes with a letter and a number';
      }
      if (!v.confirm) errs.confirm = 'Confirm your password';
      else if (v.confirm !== v.password) errs.confirm = 'Passwords don’t match';
      L.signup = { name: v.name, email: v.email };
      L.errors = errs;
      L.banner = '';
      if (Object.keys(errs).length) {
        render();
        focusSignupError();
        return;
      }
      L.loading = true;
      L.remember = true;
      render();
      api('/api/auth/register', { method: 'POST', body: { name: v.name, email: v.email, password: v.password } })
        .then((r) => {
          L.loading = false;
          L.signup = null;
          finishLogin(r, 'Email');
        })
        .catch((err) => {
          L.loading = false;
          if (err.code === 'validation' && err.data.fields) L.errors = err.data.fields;
          else L.banner = err.message;
          render();
          focusSignupError();
        });
    },
    true,
  );
  /* =================== Init =================== */
  if (isFresh) {
    seedChats();
    save();
  }
  render();
  boot();
})();
