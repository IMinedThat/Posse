import type { App, AppAction, Field, Fields } from "./app-actions.ts";

// Every app a bot can use through Composio, and the only actions and fields it
// gets. Names come from docs.composio.dev/toolkits, and lab/app-schemas.json
// keeps what was published there so a test can compare them. Apps are listed
// only when Composio supplies the sign-in, so nobody has to register one.
const read = (
  slug: string,
  title: string,
  fields: Fields = {},
  fixed: Record<string, unknown> = {},
): AppAction => ({ slug, title, fields, fixed, write: false });
const write = (...args: Parameters<typeof read>): AppAction => ({
  ...read(...args),
  write: true,
});
// The person reads an email first and sends it themselves. See drafts.ts.
const shown = (draft: string, action: AppAction): AppAction => ({
  ...action,
  draft,
});
const kept = (action: AppAction): AppAction => ({ ...action, folder: true });
const maybe = (label: string, more: Partial<Field> = {}): Field => ({
  label,
  optional: true,
  ...more,
});
const number = (label: string): Field => ({ label, as: "number" });
const day = (label: string): Field => ({ label, as: "day" });
const figmaFile = "File key from its address, after /design/";
const period: Field = {
  label: "Period",
  choices: [
    "This Month-to-date",
    "Last Month",
    "This Fiscal Quarter-to-date",
    "Last Fiscal Quarter",
    "This Fiscal Year-to-date",
    "Last Fiscal Year",
  ],
};
const repo = { owner: "Repository owner", repo: "Repository" };
const mail = {
  recipient_email: "To (one email address)",
  subject: "Subject",
  body: { label: "Message", as: "mail" } as Field,
};
const plain = { is_html: false, include_signature: false };
// Whom an email on a card goes to. Nobody is in a box the service doesn't have.
const people = (name: string, more: Partial<Field> = {}): Field => ({
  label: `${name} (email addresses, separated by commas)`,
  as: "emails",
  ...more,
});
const copies = (name: string) => people(name, { optional: true });
const gmailPeople = {
  recipient_email: people("To", { rest: "extra_recipients" }),
  cc: copies("Cc"),
  bcc: copies("Bcc"),
};
const outlookCopies = { cc_emails: copies("Cc"), bcc_emails: copies("Bcc") };
const cells = {
  spreadsheet_id: "Spreadsheet ID",
  range: "Sheet and A1 range, e.g. Sales!B2:C3",
};
const title = { title: "Title" };
const first: App[] = [
  {
    id: "gmail",
    name: "Gmail",
    cannot:
      "delete, archive, label or mark email, open attachments or attach files",
    note: "Composio may request full mailbox access.",
    owner: read("GMAIL_GET_PROFILE", "Get own address", {}, { user_id: "me" }),
    actions: [
      read(
        "GMAIL_FETCH_EMAILS",
        "Search email",
        { query: "Gmail search" },
        { max_results: 8, verbose: false },
      ),
      read("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "Read email", {
        message_id: "Message ID",
      }),
      read("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "Read whole thread", {
        thread_id: "Thread ID",
      }),
      read(
        "GMAIL_SEARCH_PEOPLE",
        "Find someone’s address",
        { query: "Name or part of an address" },
        {
          other_contacts: true,
          page_size: 10,
          person_fields: "names,emailAddresses",
        },
      ),
      kept(write("GMAIL_CREATE_EMAIL_DRAFT", "Save draft", mail, plain)),
      shown(
        "SHOW_EMAIL_DRAFT",
        write(
          "GMAIL_SEND_EMAIL",
          "Send email",
          { ...gmailPeople, subject: mail.subject, body: mail.body },
          plain,
        ),
      ),
      shown(
        "GMAIL_SHOW_REPLY_DRAFT",
        write(
          "GMAIL_REPLY_TO_THREAD",
          "Send reply with quoted thread",
          {
            thread_id: "Thread ID",
            ...gmailPeople,
            message_body: { label: "Reply", as: "mail" },
          },
          plain,
        ),
      ),
    ],
  },
  {
    id: "googlesheets",
    name: "Google Sheets",
    cannot:
      "format cells, add working formulas, delete rows, or share a spreadsheet",
    actions: [
      read(
        "GOOGLESHEETS_SEARCH_SPREADSHEETS",
        "Find spreadsheets",
        { query: "Words in the name or the cells" },
        { max_results: 10, search_type: "both" },
      ),
      read("GOOGLESHEETS_GET_SHEET_NAMES", "List sheets in a spreadsheet", {
        spreadsheet_id: "Spreadsheet ID",
      }),
      read("GOOGLESHEETS_VALUES_GET", "Read cells", cells),
      write(
        "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND",
        "Add rows below a table",
        {
          spreadsheetId: "Spreadsheet ID",
          range: "Sheet and A1 range of the table, e.g. Sales!A1:C1",
          rows: {
            label: "Rows of values, separated by tabs and new lines",
            as: "rows",
            into: "values",
          },
        },
        { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" },
      ),
      write("GOOGLESHEETS_CREATE_GOOGLE_SHEET1", "Create spreadsheet", title),
      write(
        "GOOGLESHEETS_VALUES_UPDATE",
        "Overwrite cells",
        { ...cells, values: "Rows of values, separated by tabs and new lines" },
        { value_input_option: "RAW", auto_expand_sheet: false },
      ),
    ],
  },
  {
    id: "googledocs",
    name: "Google Docs",
    actions: [
      read(
        "GOOGLEDOCS_SEARCH_DOCUMENTS",
        "Find documents",
        { query: "Words in the document" },
        { max_results: 10, response_detail: "minimal" },
      ),
      read("GOOGLEDOCS_GET_DOCUMENT_PLAINTEXT", "Read document", {
        document_id: "Document ID",
      }),
      write("GOOGLEDOCS_CREATE_DOCUMENT", "Create document", {
        ...title,
        text: "Document text",
      }),
      write(
        "GOOGLEDOCS_INSERT_TEXT_ACTION",
        "Append text",
        { document_id: "Document ID", text_to_insert: "Text to add" },
        { append_to_end: true },
      ),
    ],
  },
  {
    id: "github",
    name: "GitHub",
    cannot:
      "read or change code, edit or close issues, or review or merge pull requests",
    actions: [
      read(
        "GITHUB_SEARCH_REPOSITORIES",
        "Search repositories",
        { q: "GitHub search" },
        { per_page: 10 },
      ),
      read(
        "GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS",
        "Find issues and pull requests",
        { q: "GitHub search with repo:owner/name" },
        { per_page: 10 },
      ),
      read("GITHUB_GET_AN_ISSUE", "Read issue", {
        ...repo,
        issue_number: number("Issue number"),
      }),
      read("GITHUB_GET_A_PULL_REQUEST", "Read pull request", {
        ...repo,
        pull_number: number("Pull request number"),
      }),
      write("GITHUB_CREATE_AN_ISSUE", "Open issue", {
        ...repo,
        ...title,
        body: "Issue description",
      }),
      write(
        "GITHUB_CREATE_AN_ISSUE_COMMENT",
        "Comment on issue or pull request",
        {
          ...repo,
          issue_number: number("Issue or pull request number"),
          body: "Comment",
        },
      ),
    ],
  },
  {
    id: "googledrive",
    name: "Google Drive",
    cannot:
      "read what is in a file, or upload, move, rename, delete or share one",
    actions: [
      read(
        "GOOGLEDRIVE_FIND_FILE",
        "Find files",
        { q: "File name or Drive query" },
        { pageSize: 20 },
      ),
      write("GOOGLEDRIVE_CREATE_FOLDER", "Create folder", {
        name: "Folder name",
      }),
      write(
        "GOOGLEDRIVE_CREATE_FILE_FROM_TEXT",
        "Save text file",
        { file_name: "File name", text_content: "Text" },
        { mime_type: "text/plain" },
      ),
    ],
  },
  {
    id: "googlecalendar",
    name: "Google Calendar",
    cannot:
      "delete events, invite or notify guests, change a title or place, add all-day or repeating events, or use other calendars",
    actions: [
      read(
        "GOOGLECALENDAR_FIND_EVENT",
        "Find events",
        { time_min: "Start with UTC offset", time_max: "End with UTC offset" },
        { max_results: 20 },
      ),
      read(
        "GOOGLECALENDAR_FIND_FREE_SLOTS",
        "Find free time",
        { time_min: "Start with UTC offset", time_max: "End with UTC offset" },
        { items: ["primary"] },
      ),
      write(
        "GOOGLECALENDAR_PATCH_EVENT",
        "Move event without telling guests",
        {
          event_id: "Event ID",
          start_time: "New start with UTC offset",
          end_time: "New end with UTC offset",
        },
        { calendar_id: "primary", send_updates: "none" },
      ),
      write(
        "GOOGLECALENDAR_CREATE_EVENT",
        "Add event without guests",
        {
          summary: "Event title",
          start_datetime: "Start with UTC offset",
          end_datetime: "End with UTC offset",
        },
        { send_updates: "none", create_meeting_room: false },
      ),
    ],
  },
  {
    id: "googleslides",
    name: "Google Slides",
    actions: [
      read("GOOGLESLIDES_PRESENTATIONS_GET", "Read presentation", {
        presentationId: "Presentation ID",
      }),
      write(
        "GOOGLESLIDES_CREATE_SLIDES_MARKDOWN",
        "Create presentation from an outline",
        {
          ...title,
          markdown_text: "Slides in Markdown, with a line of --- between them",
        },
      ),
      write(
        "GOOGLESLIDES_CREATE_PRESENTATION",
        "Create blank presentation",
        title,
      ),
    ],
  },
];
const more: App[] = [
  {
    id: "google_classroom",
    name: "Google Classroom",
    shelf: "Google Workspace",
    words: "school homework assignments teacher student course",
    note: "Schools can block other apps from using their accounts.",
    actions: [
      read(
        "GOOGLE_CLASSROOM_COURSES_LIST",
        "List courses",
        {},
        { pageSize: 30, courseStates: ["ACTIVE"] },
      ),
      read(
        "GOOGLE_CLASSROOM_COURSE_WORK_LIST",
        "List assignments",
        { courseId: "Course ID" },
        { orderBy: "dueDate desc", pageSize: 30 },
      ),
      read(
        "GOOGLE_CLASSROOM_COURSES_ANNOUNCEMENTS_LIST",
        "Read announcements",
        { courseId: "Course ID" },
        { pageSize: 20 },
      ),
      read(
        "GOOGLE_CLASSROOM_COURSE_WORK_STUDENT_SUBMISSIONS_LIST",
        "Check what I handed in",
        { courseId: "Course ID", courseWorkId: "Assignment ID, or - for all" },
        { userId: "me", pageSize: 30 },
      ),
    ],
  },
  {
    id: "calendly",
    name: "Calendly",
    actions: [
      read("CALENDLY_GET_USER", "Read my profile", {}, { uuid: "me" }),
      read(
        "CALENDLY_LIST_EVENT_TYPES",
        "List meeting types",
        { user: "User address from my profile" },
        { active: true, count: 20 },
      ),
      read(
        "CALENDLY_LIST_SCHEDULED_EVENTS",
        "List booked meetings",
        {
          user: "User address from my profile",
          min_start_time: { label: "From", as: "utc" },
        },
        { status: "active", sort: "start_time:asc", count: 20 },
      ),
      write(
        "CALENDLY_CREATE_SINGLE_USE_SCHEDULING_LINK",
        "Create one-time booking link",
        { owner: "Meeting type address" },
        { owner_type: "EventType", max_event_count: 1 },
      ),
    ],
  },
  {
    id: "googletasks",
    name: "Google Tasks",
    shelf: "Google Workspace",
    words: "to do list reminders",
    actions: [
      read(
        "GOOGLETASKS_LIST_ALL_TASKS",
        "List open tasks",
        {},
        { showCompleted: false, max_tasks_total: 100 },
      ),
      read("GOOGLETASKS_LIST_TASK_LISTS", "List task lists"),
      write("GOOGLETASKS_INSERT_TASK", "Add task", {
        tasklist_id: "Task list ID, or @default",
        ...title,
        notes: maybe("Notes"),
        due: maybe("Due day", { as: "daystart" }),
      }),
      write(
        "GOOGLETASKS_PATCH_TASK",
        "Complete task",
        { tasklist_id: "Task list ID", task_id: "Task ID" },
        { status: "completed" },
      ),
    ],
  },
  {
    id: "googlemeet",
    name: "Google Meet",
    shelf: "Google Workspace",
    words: "video call meeting transcript",
    actions: [
      read(
        "GOOGLEMEET_LIST_CONFERENCE_RECORDS",
        "List past meetings",
        {},
        { page_size: 20 },
      ),
      read(
        "GOOGLEMEET_GET_TRANSCRIPTS_BY_CONFERENCE_RECORD_ID",
        "Find transcripts",
        { conference_record_id: "Past meeting ID" },
      ),
      read(
        "GOOGLEMEET_LIST_TRANSCRIPT_ENTRIES",
        "Read transcript",
        {
          conference_record_id: "Past meeting ID",
          transcript_id: "Transcript ID",
        },
        { page_size: 100 },
      ),
      write("GOOGLEMEET_CREATE_MEET", "Create meeting link"),
    ],
  },
  {
    id: "outlook",
    name: "Outlook",
    shelf: "Mail and meetings",
    words: "microsoft email mail calendar hotmail office 365",
    owner: read(
      "OUTLOOK_GET_PROFILE",
      "Get own address",
      {},
      { user_id: "me" },
    ),
    actions: [
      read(
        "OUTLOOK_SEARCH_MESSAGES",
        "Search email",
        { query: "Search, e.g. from:ana@example.com invoice" },
        { size: 10 },
      ),
      read("OUTLOOK_GET_MESSAGE", "Read email", { message_id: "Message ID" }),
      read(
        "OUTLOOK_GET_CALENDAR_VIEW",
        "Find events",
        {
          start_datetime: "Start with UTC offset",
          end_datetime: "End with UTC offset",
        },
        { top: 25 },
      ),
      kept(
        write(
          "OUTLOOK_CREATE_DRAFT",
          "Save draft",
          {
            to: {
              label: "To (one email address)",
              as: "email",
              into: "to_recipients.0",
            },
            subject: "Subject",
            body: { label: "Message", as: "mail" },
          },
          { is_html: false },
        ),
      ),
      shown(
        "SHOW_EMAIL_DRAFT",
        write(
          "OUTLOOK_SEND_EMAIL",
          "Send email",
          {
            to: people("To", { joined: true }),
            ...outlookCopies,
            subject: "Subject",
            body: { label: "Message", as: "mail" },
          },
          { is_html: false },
        ),
      ),
      shown(
        "OUTLOOK_SHOW_REPLY_DRAFT",
        write(
          "OUTLOOK_REPLY_EMAIL",
          "Send reply",
          {
            message_id: "Message ID",
            ...outlookCopies,
            comment: { label: "Reply", as: "mail" },
          },
          { is_html: false },
        ),
      ),
      write(
        "OUTLOOK_CALENDAR_CREATE_EVENT",
        "Add event without guests",
        {
          subject: "Event title",
          start_datetime: { label: "Start with UTC offset", as: "utc" },
          end_datetime: { label: "End with UTC offset", as: "utc" },
          location: maybe("Place"),
        },
        { time_zone: "UTC" },
      ),
    ],
  },
  {
    id: "slack",
    name: "Slack",
    note: "Some workspaces need an admin to approve this first.",
    shelf: "Mail and meetings",
    words: "chat messages team channel",
    actions: [
      read(
        "SLACK_SEARCH_MESSAGES",
        "Search messages",
        { query: "Search, e.g. budget in:#finance" },
        { count: 15 },
      ),
      read(
        "SLACK_FIND_CHANNELS",
        "Find channels",
        { query: "Channel name or topic" },
        { limit: 20 },
      ),
      read(
        "SLACK_FIND_USERS",
        "Find people",
        { search_query: "Name or email" },
        { limit: 20 },
      ),
      read(
        "SLACK_FETCH_CONVERSATION_HISTORY",
        "Read channel",
        { channel: "Channel ID" },
        { limit: 30 },
      ),
      read(
        "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
        "Read thread",
        { channel: "Channel ID", ts: "Timestamp of the first message" },
        { limit: 50 },
      ),
      write("SLACK_SEND_MESSAGE", "Send message", {
        channel: "Channel or conversation ID",
        markdown_text: "Message",
        thread_ts: maybe("Timestamp of the message to answer in its thread"),
      }),
    ],
  },
  {
    id: "microsoft_teams",
    name: "Microsoft Teams",
    note: "Needs a work or school account. An admin may have to approve this first.",
    shelf: "Mail and meetings",
    words: "chat messages channel office 365",
    actions: [
      read(
        "MICROSOFT_TEAMS_SEARCH_MESSAGES",
        "Search messages",
        { query: "Search, e.g. from:ana@example.com budget" },
        { size: 15 },
      ),
      read(
        "MICROSOFT_TEAMS_CHATS_GET_ALL_CHATS",
        "List chats",
        {},
        { user_id: "me", limit: 30 },
      ),
      read(
        "MICROSOFT_TEAMS_LIST_USER_CHAT_MESSAGES",
        "Read chat",
        { chat_id: "Chat ID" },
        { user_id: "me", limit: 30 },
      ),
      read(
        "MICROSOFT_TEAMS_LIST_USER_JOINED_TEAMS",
        "List teams",
        {},
        { user_id: "me" },
      ),
      read("MICROSOFT_TEAMS_TEAMS_LIST_CHANNELS", "List channels", {
        team_id: "Team ID",
      }),
      read(
        "MICROSOFT_TEAMS_TEAMS_LIST_CHANNEL_MESSAGES",
        "Read channel",
        { team_id: "Team ID", channel_id: "Channel ID" },
        { top: 30 },
      ),
      write(
        "MICROSOFT_TEAMS_TEAMS_POST_CHAT_MESSAGE",
        "Send chat message",
        { chat_id: "Chat ID", content: "Message" },
        { content_type: "text" },
      ),
      write(
        "MICROSOFT_TEAMS_TEAMS_POST_CHANNEL_MESSAGE",
        "Post in channel",
        { team_id: "Team ID", channel_id: "Channel ID", content: "Message" },
        { content_type: "text" },
      ),
    ],
  },
  {
    id: "zoom",
    name: "Zoom",
    note: "Meeting summaries need a Zoom plan that includes them.",
    shelf: "Mail and meetings",
    words: "video call meeting summary",
    actions: [
      read(
        "ZOOM_LIST_MEETINGS",
        "List meetings",
        {
          type: {
            label: "Which meetings",
            choices: ["upcoming", "previous_meetings"],
          },
        },
        { user_id: "me", page_size: 30 },
      ),
      read("ZOOM_LIST_PAST_MEETING_INSTANCES", "Find past sessions", {
        meetingId: "Meeting number",
      }),
      read("ZOOM_GET_A_MEETING_SUMMARY", "Read meeting summary", {
        meetingId: "Past session ID",
      }),
      write(
        "ZOOM_CREATE_A_MEETING",
        "Schedule meeting",
        {
          topic: "Title",
          start_time: { label: "Start with UTC offset", as: "utc" },
          duration: number("Length in minutes"),
          agenda: maybe("Agenda"),
        },
        { type: 2, user_id: "me", timezone: "UTC" },
      ),
    ],
  },
  {
    id: "fathom",
    name: "Fathom",
    shelf: "Mail and meetings",
    words: "meeting notes recordings transcript call",
    actions: [
      read(
        "FATHOM_LIST_MEETINGS",
        "List meetings",
        {},
        { include_summary: false, include_transcript: false },
      ),
      read("FATHOM_GET_RECORDING_SUMMARY", "Read summary", {
        recording_id: number("Recording ID"),
      }),
      read("FATHOM_GET_RECORDING_TRANSCRIPT", "Read transcript", {
        recording_id: number("Recording ID"),
      }),
    ],
  },
  {
    id: "dropbox",
    name: "Dropbox",
    shelf: "Files and notes",
    words: "files folders storage cloud",
    actions: [
      read(
        "DROPBOX_FILES_SEARCH",
        "Find files",
        { query: "Words in the name or text" },
        { path: "", mode: "filename_and_content", max_results: 20 },
      ),
      read(
        "DROPBOX_LIST_FILES_IN_FOLDER",
        "List folder",
        { path: "Folder, e.g. /Projects" },
        { limit: 100, recursive: false },
      ),
      write(
        "DROPBOX_CREATE_FOLDER",
        "Create folder",
        { path: "New folder, e.g. /Projects/2027" },
        { autorename: false },
      ),
    ],
  },
  {
    id: "one_drive",
    name: "OneDrive",
    shelf: "Files and notes",
    words: "microsoft files folders storage cloud office 365",
    actions: [
      read(
        "ONE_DRIVE_SEARCH_ITEMS",
        "Find files",
        { q: "Words in the name or text" },
        { top: 20 },
      ),
      read(
        "ONE_DRIVE_ONEDRIVE_LIST_ITEMS",
        "List main folder",
        {},
        { top: 100 },
      ),
      write(
        "ONE_DRIVE_ONEDRIVE_CREATE_TEXT_FILE",
        "Create text file",
        {
          name: "File name, e.g. notes.txt",
          content: "Text",
          folder: "Folder, or / for the main one",
        },
        { conflict_behavior: "fail" },
      ),
      write(
        "ONE_DRIVE_ONEDRIVE_CREATE_FOLDER",
        "Create folder",
        { name: "Folder name", parent_folder: maybe("Inside this folder") },
        { conflict_behavior: "fail" },
      ),
    ],
  },
  {
    id: "excel",
    name: "Excel",
    shelf: "Files and notes",
    words: "microsoft spreadsheet workbook cells office 365",
    actions: [
      read(
        "EXCEL_LIST_FILES",
        "List files",
        { path: maybe("Folder, or leave empty for the main one") },
        { top: 100 },
      ),
      read("EXCEL_LIST_WORKSHEETS", "List worksheets", {
        item_id: "Workbook ID",
      }),
      read("EXCEL_GET_RANGE", "Read cells", {
        item_id: "Workbook ID",
        worksheet_id: "Worksheet name",
        address: "Cells, e.g. A1:D20",
      }),
      write("EXCEL_UPDATE_RANGE", "Overwrite cells", {
        item_id: "Workbook ID",
        worksheet_id: "Worksheet name",
        address: "Cells, e.g. B2:C3",
        values: "Rows of values, separated by tabs and new lines",
      }),
    ],
  },
  {
    id: "onenote",
    name: "OneNote",
    shelf: "Files and notes",
    words: "microsoft notes notebook office 365",
    actions: [
      read("ONENOTE_LIST_USER_PAGES", "List pages", {}, { top: 50 }),
      read(
        "ONENOTE_GET_ONENOTE_USER_PAGE_CONTENT",
        "Read page",
        { page_id: "Page ID" },
        { user_id: "me" },
      ),
      write(
        "ONENOTE_CREATE_USER_PAGES",
        "Create page",
        {
          text: {
            label: "Page text. The first line is the title",
            as: "page",
            into: "html_content",
          },
        },
        { user_id: "me" },
      ),
    ],
  },
  {
    id: "box",
    name: "Box",
    shelf: "Files and notes",
    words: "files folders storage cloud",
    actions: [
      read(
        "BOX_SEARCH_FOR_CONTENT",
        "Find files",
        { query: "Words in the name or text" },
        { limit: 20 },
      ),
      read(
        "BOX_LIST_ITEMS_IN_FOLDER",
        "List folder",
        { folder_id: "Folder ID, or 0 for All Files" },
        { limit: 100 },
      ),
      write("BOX_CREATE_FOLDER", "Create folder", {
        name: "Folder name",
        parent__id: "Inside folder ID, or 0 for All Files",
      }),
    ],
  },
  {
    id: "notion",
    name: "Notion",
    actions: [
      read(
        "NOTION_SEARCH_NOTION_PAGE",
        "Find pages and databases",
        {
          query: "Words in the title",
          filter_value: { label: "Look for", choices: ["page", "database"] },
        },
        { page_size: 20 },
      ),
      read("NOTION_GET_PAGE_MARKDOWN", "Read page", { page_id: "Page ID" }),
      read(
        "NOTION_QUERY_DATABASE",
        "Read database",
        { database_id: "Database ID" },
        { page_size: 30 },
      ),
      write("NOTION_CREATE_NOTION_PAGE", "Create page", {
        parent_id: "Inside page or database ID",
        ...title,
        markdown: "Page text",
      }),
      write(
        "NOTION_ADD_MULTIPLE_PAGE_CONTENT",
        "Add text to page",
        {
          parent_block_id: "Page ID",
          text: { label: "Text to add", into: "content_blocks.0.content" },
        },
        { content_blocks: [{ block_property: "paragraph" }] },
      ),
      write("NOTION_CREATE_COMMENT", "Comment on page", {
        parent_page_id: "Page ID",
        text: { label: "Comment", into: "comment.content" },
      }),
    ],
  },
  {
    id: "airtable",
    name: "Airtable",
    actions: [
      read("AIRTABLE_LIST_BASES", "List bases"),
      read("AIRTABLE_GET_BASE_SCHEMA", "List tables and fields", {
        baseId: "Base ID",
      }),
      read(
        "AIRTABLE_LIST_RECORDS",
        "Read records",
        {
          baseId: "Base ID",
          tableIdOrName: "Table",
          filterByFormula: maybe("Formula filter, e.g. {Status}='Open'"),
        },
        { maxRecords: 50 },
      ),
      write(
        "AIRTABLE_CREATE_RECORDS",
        "Add record",
        {
          baseId: "Base ID",
          tableIdOrName: "Table",
          fields: {
            label: "One “Field: value” on each line",
            as: "record",
            into: "records.0.fields",
          },
        },
        { typecast: true },
      ),
      write("AIRTABLE_CREATE_COMMENT", "Comment on record", {
        baseId: "Base ID",
        tableIdOrName: "Table",
        recordId: "Record ID",
        text: "Comment",
      }),
    ],
  },
  {
    id: "todoist",
    name: "Todoist",
    actions: [
      read(
        "TODOIST_FILTER_TASKS",
        "Find tasks",
        { query: "Todoist filter, e.g. today | overdue" },
        { limit: 50 },
      ),
      read("TODOIST_GET_ALL_PROJECTS", "List projects", {}, { limit: 100 }),
      write("TODOIST_CREATE_TASK", "Add task", {
        content: "Task",
        description: maybe("Details"),
        due_string: maybe("Due, e.g. tomorrow at 3pm"),
        project_id: maybe("Project ID"),
      }),
      write("TODOIST_CLOSE_TASK_V1", "Complete task", { task_id: "Task ID" }),
    ],
  },
  {
    id: "linear",
    name: "Linear",
    actions: [
      read(
        "LINEAR_SEARCH_ISSUES",
        "Search issues",
        { query: "Words or issue number" },
        { first: 20 },
      ),
      read("LINEAR_GET_LINEAR_ISSUE", "Read issue", {
        issue_id: "Issue, e.g. ENG-123",
      }),
      read("LINEAR_LIST_LINEAR_TEAMS", "List teams", {}, { first: 50 }),
      write("LINEAR_CREATE_LINEAR_ISSUE", "Create issue", {
        team_id: "Team ID",
        ...title,
        description: maybe("Description"),
      }),
      write("LINEAR_CREATE_LINEAR_COMMENT", "Comment on issue", {
        issueId: "Issue, e.g. ENG-123",
        body: "Comment",
      }),
    ],
  },
  {
    id: "trello",
    name: "Trello",
    shelf: "Tasks and projects",
    words: "boards cards kanban lists",
    actions: [
      read(
        "TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER",
        "List boards",
        {},
        { idMember: "me", filter: "open", fields: "name,url" },
      ),
      read(
        "TRELLO_GET_BOARDS_LISTS_BY_ID_BOARD",
        "List columns",
        { idBoard: "Board ID" },
        { fields: "name" },
      ),
      read(
        "TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD",
        "List cards",
        { idBoard: "Board ID" },
        { fields: "name,desc,due,idList,url" },
      ),
      read(
        "TRELLO_GET_SEARCH",
        "Search cards",
        { query: "Words in the card" },
        { modelTypes: "cards", cards_limit: "20" },
      ),
      write("TRELLO_ADD_CARDS", "Add card", {
        idList: "Column ID",
        name: "Card title",
        desc: maybe("Description"),
      }),
      write("TRELLO_ADD_CARDS_ACTIONS_COMMENTS_BY_ID_CARD", "Comment on card", {
        idCard: "Card ID",
        text: "Comment",
      }),
      write("TRELLO_UPDATE_CARDS_ID_LIST_BY_ID_CARD", "Move card", {
        idCard: "Card ID",
        value: "New column ID",
      }),
    ],
  },
  {
    id: "asana",
    name: "Asana",
    shelf: "Tasks and projects",
    words: "work projects to do",
    actions: [
      read(
        "ASANA_GET_MULTIPLE_WORKSPACES",
        "List workspaces",
        {},
        { limit: 50 },
      ),
      read(
        "ASANA_GET_WORKSPACE_PROJECTS",
        "List projects",
        { workspace_gid: "Workspace ID" },
        { limit: 50 },
      ),
      read(
        "ASANA_GET_TASKS_FROM_A_PROJECT",
        "List tasks",
        { project_gid: "Project ID" },
        { limit: 50 },
      ),
      read("ASANA_GET_A_TASK", "Read task", { task_gid: "Task ID" }),
      write("ASANA_CREATE_A_TASK", "Add task", {
        project: { label: "Project ID", into: "data.projects.0" },
        name: { label: "Task", into: "data.name" },
        notes: maybe("Details", { into: "data.notes" }),
        due: maybe("Due day", { as: "day", into: "data.due_on" }),
      }),
      write("ASANA_CREATE_TASK_COMMENT", "Comment on task", {
        task_id: "Task ID",
        text: "Comment",
      }),
    ],
  },
  {
    id: "jira",
    name: "Jira",
    note: "You may be asked for your site name. It is the part before .atlassian.net in its address.",
    shelf: "Tasks and projects",
    words: "atlassian issues tickets bugs sprint",
    actions: [
      read(
        "JIRA_SEARCH_FOR_ISSUES_USING_JQL_GET",
        "Search issues",
        { jql: "JQL, e.g. assignee = currentUser() AND status != Done" },
        { max_results: 20 },
      ),
      read("JIRA_GET_ISSUE", "Read issue", {
        issue_id_or_key: "Issue, e.g. PROJ-123",
      }),
      read("JIRA_GET_ALL_PROJECTS", "List projects", {}, { maxResults: 50 }),
      write("JIRA_CREATE_ISSUE", "Create issue", {
        project_key: "Project key, e.g. PROJ",
        issue_type: "Type, e.g. Task or Bug",
        summary: "Title",
        description: maybe("Description"),
      }),
      write("JIRA_ADD_COMMENT", "Comment on issue", {
        issue_id_or_key: "Issue, e.g. PROJ-123",
        comment: "Comment",
      }),
    ],
  },
  {
    id: "confluence",
    name: "Confluence",
    note: "You may be asked for your site name. It is the part before .atlassian.net in its address.",
    shelf: "Files and notes",
    words: "atlassian wiki documents pages",
    actions: [
      read(
        "CONFLUENCE_CQL_SEARCH",
        "Search pages",
        { cql: 'CQL, e.g. type = page AND text ~ "roadmap"' },
        { limit: 15 },
      ),
      read("CONFLUENCE_GET_PAGE_BY_ID", "Read page", { id: "Page ID" }),
      read("CONFLUENCE_LIST_SPACES", "List spaces", {}, { limit: 50 }),
      write(
        "CONFLUENCE_CREATE_PAGE",
        "Create page",
        {
          spaceId: "Space ID or key",
          ...title,
          text: { label: "Page text", as: "html", into: "body.storage.value" },
        },
        { body: { storage: { representation: "storage" } } },
      ),
      write(
        "CONFLUENCE_CREATE_FOOTER_COMMENT",
        "Comment on page",
        {
          pageId: "Page ID",
          text: { label: "Comment", as: "html", into: "body.value" },
        },
        { body: { representation: "storage" } },
      ),
    ],
  },
  {
    id: "clickup",
    name: "ClickUp",
    shelf: "Tasks and projects",
    words: "work to do lists",
    actions: [
      read("CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES", "List workspaces"),
      read("CLICKUP_GET_SPACES", "List spaces", { team_id: "Workspace ID" }),
      read("CLICKUP_GET_FOLDERS", "List folders", { space_id: "Space ID" }),
      read("CLICKUP_GET_LISTS", "List lists in folder", {
        folder_id: "Folder ID",
      }),
      read("CLICKUP_GET_FOLDERLESS_LISTS", "List lists outside folders", {
        space_id: "Space ID",
      }),
      read(
        "CLICKUP_GET_FILTERED_TEAM_TASKS",
        "List open tasks",
        {
          team_Id: "Workspace ID",
          list: maybe("Only this list ID", { into: "list_ids.0" }),
        },
        { order_by: "updated", page: 0 },
      ),
      read("CLICKUP_GET_TASK", "Read task", { task_id: "Task ID" }),
      write("CLICKUP_CREATE_TASK", "Add task", {
        list_id: "List ID",
        name: "Task",
        description: maybe("Details"),
        due_date: maybe("Due day", { as: "millis" }),
      }),
    ],
  },
  {
    id: "monday",
    name: "monday.com",
    shelf: "Tasks and projects",
    words: "boards items work",
    actions: [
      read("MONDAY_BOARDS", "List boards", {}, { state: "active", limit: 50 }),
      read(
        "MONDAY_ITEMS_PAGE",
        "List items",
        { board_id: number("Board ID") },
        { limit: 50, include_column_values: true },
      ),
      read(
        "MONDAY_GET_UPDATES",
        "Read item updates",
        { item_id: "Item ID" },
        { limit: 25 },
      ),
      write("MONDAY_CREATE_ITEM", "Add item", {
        board_id: "Board ID",
        item_name: "Item",
        group_id: maybe("Group ID"),
      }),
      write("MONDAY_CREATE_UPDATE", "Post update on item", {
        item_id: number("Item ID"),
        body: "Update",
      }),
    ],
  },
  {
    id: "microsoft_todo",
    name: "Microsoft To Do",
    shelf: "Tasks and projects",
    words: "tasks list reminders office 365",
    actions: [
      read(
        "MICROSOFT_TODO_LIST_TASK_LISTS",
        "List task lists",
        {},
        { top: 50 },
      ),
      read(
        "MICROSOFT_TODO_LIST_TASKS",
        "List tasks",
        { list_id: "Task list ID" },
        { top: 50 },
      ),
      write(
        "MICROSOFT_TODO_CREATE_TASK",
        "Add task",
        {
          list_id: "Task list ID",
          title: "Task",
          body_content: maybe("Notes"),
          due_date_time: maybe("Due day", { as: "midnight" }),
        },
        { time_zone: "UTC", body_content_type: "text" },
      ),
      write("MICROSOFT_TODO_COMPLETE_TASK", "Complete task", {
        list_id: "Task list ID",
        task_id: "Task ID",
      }),
    ],
  },
  {
    id: "ticktick",
    name: "TickTick",
    shelf: "Tasks and projects",
    words: "to do list reminders",
    actions: [
      read("TICKTICK_SEARCH_TASKS", "Find tasks", {
        keywords: "Words in the task",
      }),
      read("TICKTICK_GET_USER_PROJECT", "List projects"),
      write("TICKTICK_CREATE_TASK", "Add task", {
        title: "Task",
        content: maybe("Details"),
        projectId: maybe("Project ID, or leave empty for Inbox"),
      }),
      write("TICKTICK_COMPLETE_TASK", "Complete task", {
        project_id: "Project ID",
        task_id: "Task ID",
      }),
    ],
  },
  {
    id: "hubspot",
    name: "HubSpot",
    shelf: "Business",
    words: "crm sales contacts deals customers",
    actions: [
      read(
        "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA",
        "Find contacts",
        { query: "Name, email or company" },
        { limit: 20 },
      ),
      read(
        "HUBSPOT_SEARCH_COMPANIES",
        "Find companies",
        { query: "Company name or website" },
        { limit: 20 },
      ),
      read(
        "HUBSPOT_SEARCH_DEALS",
        "Find deals",
        { query: "Words in the deal" },
        { limit: 20 },
      ),
      write("HUBSPOT_CREATE_CONTACT", "Add contact", {
        email: { label: "Email", as: "email" },
        firstname: "First name",
        lastname: maybe("Last name"),
        company: maybe("Company"),
        phone: maybe("Phone"),
      }),
      write(
        "HUBSPOT_CREATE_TASK",
        "Add task",
        {
          hs_task_subject: "Task",
          hs_task_body: maybe("Notes"),
          hs_timestamp: { label: "Due with UTC offset", as: "utc" },
        },
        { hs_task_status: "NOT_STARTED", hs_task_type: "TODO" },
      ),
    ],
  },
  {
    id: "salesforce",
    name: "Salesforce",
    note: "Some companies need an admin to approve this first.",
    shelf: "Business",
    words: "crm sales leads accounts opportunities customers",
    actions: [
      read(
        "SALESFORCE_SEARCH_ACCOUNTS",
        "Find accounts",
        { name: "Account name" },
        { limit: 20 },
      ),
      read(
        "SALESFORCE_SEARCH_CONTACTS",
        "Find contacts",
        { name: "Contact name" },
        { limit: 20 },
      ),
      read(
        "SALESFORCE_SEARCH_LEADS",
        "Find leads",
        { name: "Lead name" },
        { limit: 20 },
      ),
      read(
        "SALESFORCE_SEARCH_OPPORTUNITIES",
        "Find opportunities",
        { name: "Opportunity name" },
        { limit: 20 },
      ),
      write("SALESFORCE_CREATE_LEAD", "Add lead", {
        LastName: "Last name",
        FirstName: maybe("First name"),
        Company: "Company",
        Email: maybe("Email", { as: "email" }),
        Phone: maybe("Phone"),
      }),
      write("SALESFORCE_CREATE_TASK", "Add task", {
        subject: "Task",
        description: maybe("Notes"),
        activity_date: maybe("Due day", { as: "day" }),
        who_id: maybe("Contact or lead ID"),
      }),
    ],
  },
  {
    id: "pipedrive",
    name: "Pipedrive",
    shelf: "Business",
    words: "crm sales deals contacts",
    actions: [
      read(
        "PIPEDRIVE_SEARCH_PERSONS",
        "Find people",
        { term: "Name, email or phone" },
        { limit: 20 },
      ),
      read(
        "PIPEDRIVE_SEARCH_ORGANIZATIONS",
        "Find organizations",
        { term: "Organization name" },
        { limit: 20 },
      ),
      read(
        "PIPEDRIVE_SEARCH_DEALS",
        "Find deals",
        { term: "Words in the deal" },
        { limit: 20 },
      ),
      write("PIPEDRIVE_ADD_A_PERSON", "Add person", {
        name: "Name",
        email: maybe("Email", { as: "email", into: "email.0.value" }),
        phone: maybe("Phone", { into: "phone.0.value" }),
      }),
      write("PIPEDRIVE_ADD_A_DEAL", "Add deal", {
        ...title,
        person_id: maybe("Person ID", { as: "number" }),
        value: maybe("Value", { as: "number" }),
        currency: maybe("Currency, e.g. USD"),
      }),
      write("PIPEDRIVE_ADD_NOTE", "Add note to deal", {
        deal_id: number("Deal ID"),
        content: { label: "Note", as: "html" },
      }),
    ],
  },
  {
    id: "ynab",
    name: "YNAB",
    shelf: "Everyday",
    words: "budget money spending you need a budget personal finance",
    note: "Posse only reads your budget. Your model sees the amounts you ask about.",
    actions: [
      read("YNAB_LIST_BUDGETS", "List budgets"),
      read("YNAB_GET_BUDGET_MONTH", "Read a month’s budget", {
        budget_id: "Budget ID, or last-used",
        month: "First day of the month, like 2027-01-01, or current",
      }),
      read("YNAB_LIST_ACCOUNTS", "List accounts and balances", {
        budget_id: "Budget ID, or last-used",
      }),
      read("YNAB_LIST_TRANSACTIONS", "List transactions", {
        budget_id: "Budget ID, or last-used",
        since_date: day("Since"),
      }),
    ],
  },
  {
    id: "stripe",
    name: "Stripe",
    shelf: "Business",
    words: "payments money invoices customers subscriptions",
    // Reads only. Nothing here can move money or change what someone is billed.
    actions: [
      read("STRIPE_RETRIEVE_BALANCE", "Check balance"),
      read(
        "STRIPE_SEARCH_CUSTOMERS",
        "Find customers",
        { query: "Stripe search, e.g. email:'ana@example.com'" },
        { limit: 20 },
      ),
      read(
        "STRIPE_LIST_CHARGES",
        "List payments",
        { customer: maybe("Customer ID") },
        { limit: 25 },
      ),
      read(
        "STRIPE_LIST_INVOICES",
        "List invoices",
        {
          status: maybe("Status", {
            choices: ["draft", "open", "paid", "uncollectible", "void"],
          }),
          customer: maybe("Customer ID"),
        },
        { limit: 25 },
      ),
      read(
        "STRIPE_LIST_SUBSCRIPTIONS",
        "List subscriptions",
        { customer: maybe("Customer ID") },
        { limit: 25 },
      ),
      read("STRIPE_LIST_PAYOUTS", "List payouts", {}, { limit: 25 }),
    ],
  },
  {
    id: "quickbooks",
    name: "QuickBooks",
    shelf: "Business",
    words: "accounting money invoices finance profit",
    actions: [
      read("QUICKBOOKS_GET_PROFIT_AND_LOSS_REPORT", "Profit and loss", {
        date_macro: period,
      }),
      read("QUICKBOOKS_GET_BALANCE_SHEET_REPORT", "Balance sheet", {
        date_macro: period,
      }),
      read(
        "QUICKBOOKS_QUERY_INVOICES",
        "Find invoices",
        { status: { label: "Status", choices: ["Paid", "Unpaid"] } },
        { max_results: 30 },
      ),
      read("QUICKBOOKS_CUSTOMER_BALANCE_REPORT", "Customer balances"),
    ],
  },
  {
    id: "zendesk",
    name: "Zendesk",
    note: "You may be asked for your site name. It is the part before .zendesk.com in its address.",
    shelf: "Business",
    words: "support tickets helpdesk customers",
    actions: [
      read(
        "ZENDESK_SEARCH_ZENDESK",
        "Search tickets and people",
        { query: "Search, e.g. type:ticket status:open" },
        { per_page: 20 },
      ),
      read("ZENDESK_GET_ZENDESK_TICKET_BY_ID", "Read ticket", {
        ticket_id: number("Ticket number"),
      }),
      write("ZENDESK_CREATE_ZENDESK_TICKET", "Create ticket", {
        subject: "Subject",
        description: "Description",
        priority: maybe("Priority", {
          choices: ["low", "normal", "high", "urgent"],
        }),
      }),
      write(
        "ZENDESK_REPLY_ZENDESK_TICKET",
        "Send public reply",
        { ticket_id: number("Ticket number"), body: "Reply to the customer" },
        { public: true },
      ),
    ],
  },
  {
    id: "intercom",
    name: "Intercom",
    shelf: "Business",
    words: "support chat customers messages",
    actions: [
      read(
        "INTERCOM_LIST_CONVERSATIONS",
        "List conversations",
        {},
        { per_page: 20 },
      ),
      read("INTERCOM_GET_CONVERSATION", "Read conversation", {
        conversation_id: "Conversation ID",
      }),
      read("INTERCOM_LIST_ALL_ADMINS", "List teammates"),
      write(
        "INTERCOM_REPLY_TO_CONVERSATION",
        "Send reply",
        {
          conversation_id: "Conversation ID",
          admin_id: "Send as teammate ID",
          message_body: "Reply to the customer",
        },
        { message_type: "comment" },
      ),
    ],
  },
  {
    id: "mailchimp",
    name: "Mailchimp",
    shelf: "Business",
    words: "email marketing newsletter campaign audience",
    actions: [
      read(
        "MAILCHIMP_LIST_CAMPAIGNS",
        "List campaigns",
        {},
        { count: 20, sort_field: "send_time", sort_dir: "DESC" },
      ),
      read("MAILCHIMP_GET_CAMPAIGN_REPORT", "Campaign results", {
        campaign_id: "Campaign ID",
      }),
      read("MAILCHIMP_GET_LISTS_INFO", "List audiences", {}, { count: 20 }),
      read("MAILCHIMP_SEARCH_MEMBERS", "Find subscribers", {
        query: "Name or email",
      }),
      write("MAILCHIMP_ADD_LIST_MEMBER", "Add subscriber", {
        list_id: "Audience ID",
        email_address: { label: "Email", as: "email" },
        status: {
          label: "Status (pending asks them to confirm first)",
          choices: ["pending", "subscribed"],
        },
      }),
    ],
  },
  {
    id: "typeform",
    name: "Typeform",
    shelf: "Business",
    words: "forms survey answers responses",
    actions: [
      read(
        "TYPEFORM_LIST_FORMS",
        "List forms",
        { search: maybe("Words in the title") },
        { page_size: 30 },
      ),
      read("TYPEFORM_GET_FORM", "Read form", { form_id: "Form ID" }),
      read(
        "TYPEFORM_GET_FORM_RESPONSES",
        "Read answers",
        { form_id: "Form ID" },
        { page_size: 25 },
      ),
    ],
  },
  {
    id: "google_analytics",
    name: "Google Analytics",
    shelf: "Business",
    words: "website traffic visitors ga4 stats",
    actions: [
      read(
        "GOOGLE_ANALYTICS_LIST_ACCOUNT_SUMMARIES",
        "List websites and apps",
        {},
        { pageSize: 50 },
      ),
      read(
        "GOOGLE_ANALYTICS_RUN_REPORT",
        "Run report",
        {
          property: "Property, e.g. properties/123456",
          start: {
            label: "From, e.g. 30daysAgo or 2027-01-31",
            into: "dateRanges.0.startDate",
          },
          end: { label: "To, e.g. today", into: "dateRanges.0.endDate" },
          metric: {
            label: "Measure, e.g. activeUsers or sessions",
            into: "metrics.0.name",
          },
          dimension: maybe("Split by, e.g. country or date", {
            into: "dimensions.0.name",
          }),
        },
        { limit: 50 },
      ),
    ],
  },
  {
    id: "google_search_console",
    name: "Google Search Console",
    shelf: "Business",
    words: "seo website clicks ranking keywords",
    actions: [
      read("GOOGLE_SEARCH_CONSOLE_LIST_SITES", "List websites"),
      read(
        "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY",
        "Search results",
        {
          site_url: "Website, as listed",
          start_date: day("From"),
          end_date: day("To"),
          dimension: {
            label: "Split by",
            choices: ["query", "page", "country", "device", "date"],
            into: "dimensions.0",
          },
        },
        { row_limit: 50 },
      ),
    ],
  },
  {
    id: "youtube",
    name: "YouTube",
    shelf: "Social",
    words: "video channel playlist google",
    actions: [
      read(
        "YOUTUBE_SEARCH_YOU_TUBE",
        "Search videos",
        { q: "Search" },
        { type: "video", maxResults: 10 },
      ),
      read("YOUTUBE_GET_VIDEO_DETAILS_BATCH", "Read video details", {
        video: { label: "Video ID", into: "id.0" },
      }),
      read(
        "YOUTUBE_LIST_USER_PLAYLISTS",
        "List your playlists",
        {},
        { maxResults: 50 },
      ),
      read(
        "YOUTUBE_LIST_PLAYLIST_ITEMS",
        "List playlist videos",
        { playlistId: "Playlist ID" },
        { maxResults: 50 },
      ),
      read(
        "YOUTUBE_LIST_USER_SUBSCRIPTIONS",
        "List subscriptions",
        {},
        { maxResults: 50 },
      ),
      write(
        "YOUTUBE_CREATE_PLAYLIST",
        "Create private playlist",
        { ...title, description: maybe("Description") },
        { privacyStatus: "private" },
      ),
      write("YOUTUBE_ADD_VIDEO_TO_PLAYLIST", "Add video to playlist", {
        playlistId: "Playlist ID",
        videoId: "Video ID",
      }),
    ],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    shelf: "Social",
    words: "post network professional",
    actions: [
      read("LINKEDIN_GET_MY_INFO", "Read your profile"),
      write(
        "LINKEDIN_CREATE_LINKED_IN_POST",
        "Publish post",
        {
          author: "Post as, e.g. urn:li:person:abc123 from your profile",
          commentary: "Post",
          visibility: {
            label: "Who can see it",
            choices: ["PUBLIC", "CONNECTIONS"],
          },
        },
        { lifecycleState: "PUBLISHED" },
      ),
    ],
  },
  {
    id: "reddit",
    name: "Reddit",
    shelf: "Social",
    words: "forum community subreddit post",
    actions: [
      read(
        "REDDIT_SEARCH_ACROSS_SUBREDDITS",
        "Search posts",
        { search_query: "Search, e.g. subreddit:cooking bread" },
        { limit: 15 },
      ),
      read(
        "REDDIT_RETRIEVE_POST_COMMENTS",
        "Read post and comments",
        { article: "Post ID, without t3_" },
        { limit: 50 },
      ),
      read(
        "REDDIT_LIST_SUBSCRIBED_SUBREDDITS",
        "List your communities",
        {},
        { limit: 50 },
      ),
      read("REDDIT_GET_SUBREDDIT_RULES", "Read community rules", {
        subreddit: "Community, without r/",
      }),
      write(
        "REDDIT_CREATE_REDDIT_POST",
        "Publish text post",
        { subreddit: "Community, without r/", ...title, text: "Post" },
        { kind: "self" },
      ),
      write("REDDIT_POST_REDDIT_COMMENT", "Publish comment", {
        thing_id: "Answer to, e.g. t3_abc123",
        text: "Comment",
      }),
    ],
  },
  {
    id: "google_maps",
    name: "Google Maps",
    shelf: "Everyday",
    words: "places directions restaurants travel address",
    actions: [
      read(
        "GOOGLE_MAPS_TEXT_SEARCH",
        "Find places",
        { textQuery: "What and where, e.g. bakery in Lisbon" },
        { maxResultCount: 10 },
      ),
      read("GOOGLE_MAPS_GET_DIRECTION", "Get directions", {
        origin: "From",
        destination: "To",
        mode: {
          label: "How",
          choices: ["driving", "transit", "walking", "bicycling"],
        },
      }),
    ],
  },
  {
    id: "splitwise",
    name: "Splitwise",
    shelf: "Everyday",
    words: "expenses money friends bills split",
    actions: [
      read("SPLITWISE_GET_FRIENDS", "List friends and balances"),
      read("SPLITWISE_GET_GROUPS", "List groups"),
      read("SPLITWISE_GET_EXPENSES", "List expenses", {}, { limit: 30 }),
      write(
        "SPLITWISE_CREATE_EXPENSE",
        "Add expense, split equally",
        {
          group_id: "Group ID",
          description: "What it was for",
          cost: "Total, e.g. 42.50",
          currency_code: maybe("Currency, e.g. USD"),
        },
        { split_equally: true },
      ),
    ],
  },
  {
    id: "gitlab",
    name: "GitLab",
    shelf: "For developers",
    words: "code git issues merge requests",
    actions: [
      read(
        "GITLAB_GET_PROJECTS",
        "Find your projects",
        { search: maybe("Project name") },
        { membership: true, simple: true, per_page: 30 },
      ),
      read(
        "GITLAB_LIST_PROJECT_ISSUES",
        "List open issues",
        { id: "Project ID or path", search: maybe("Words in the issue") },
        { state: "opened", per_page: 20 },
      ),
      read(
        "GITLAB_GET_PROJECT_MERGE_REQUESTS",
        "List open merge requests",
        { id: "Project ID" },
        { state: "opened", per_page: 20 },
      ),
      write("GITLAB_CREATE_PROJECT_ISSUE", "Open issue", {
        id: "Project ID or path",
        ...title,
        description: maybe("Description"),
      }),
      write("GITLAB_CREATE_ISSUE_NOTE", "Comment on issue", {
        id: "Project ID or path",
        issue_iid: number("Issue number"),
        body: "Comment",
      }),
    ],
  },
  {
    id: "supabase",
    name: "Supabase",
    note: "Queries can only read. They can still see everything in the chosen project.",
    shelf: "For developers",
    words: "database postgres sql tables",
    actions: [
      read("SUPABASE_LIST_ALL_PROJECTS", "List projects"),
      read("SUPABASE_LIST_TABLES", "List tables", {
        project_ref: "Project ID",
      }),
      read("SUPABASE_GET_TABLE_SCHEMAS", "Read table columns", {
        project_ref: "Project ID",
        table: { label: "Table", into: "table_names.0" },
      }),
      read("SUPABASE_RUN_READ_ONLY_QUERY", "Run read-only query", {
        ref: "Project ID",
        query: "SQL",
      }),
    ],
  },
  {
    id: "figma",
    name: "Figma",
    shelf: "Files and notes",
    words: "design files comments prototype",
    actions: [
      read("FIGMA_GET_FILE_METADATA", "Check file", { file_key: figmaFile }),
      read(
        "FIGMA_GET_FILE_JSON",
        "Read file outline",
        { file_key: figmaFile },
        { depth: 2, response_detail: "minimal" },
      ),
      read("FIGMA_GET_COMMENTS_IN_A_FILE", "Read comments", {
        file_key: figmaFile,
      }),
      write("FIGMA_ADD_A_COMMENT_TO_A_FILE", "Add comment", {
        file_key: figmaFile,
        message: "Comment",
      }),
    ],
  },
];
export const apps: App[] = [...first, ...more];
