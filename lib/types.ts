export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_preapprovals: {
        Row: {
          company_id: string
          created_at: string
          creator_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          creator_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          creator_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_preapprovals_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_preapprovals_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_preapprovals_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agreement_updates: {
        Row: {
          application_id: string
          change_id: string
          company_id: string
          contract_body: string
          contract_sha256: string
          contract_title: string
          contract_version: number | null
          creator_id: string
          id: string
          lines: NonNullable<Json>
          listing_id: string
          overdue_at: string | null
          overdue_pushed_at: string | null
          pay_terms: NonNullable<Json>
          reminded_on: string | null
          sent_at: string
          sign_by: string
          signed_agreement_id: string | null
          signed_at: string | null
          starts_on: string
          status: string
          updated_at: string
          worse: boolean
        }
        ComputedFields: never
        Insert: {
          application_id: string
          change_id: string
          company_id: string
          contract_body: string
          contract_sha256: string
          contract_title: string
          contract_version?: number | null
          creator_id: string
          id?: string
          lines?: NonNullable<Json>
          listing_id: string
          overdue_at?: string | null
          overdue_pushed_at?: string | null
          pay_terms: NonNullable<Json>
          reminded_on?: string | null
          sent_at?: string
          sign_by: string
          signed_agreement_id?: string | null
          signed_at?: string | null
          starts_on: string
          status?: string
          updated_at?: string
          worse?: boolean
        }
        Update: {
          application_id?: string
          change_id?: string
          company_id?: string
          contract_body?: string
          contract_sha256?: string
          contract_title?: string
          contract_version?: number | null
          creator_id?: string
          id?: string
          lines?: NonNullable<Json>
          listing_id?: string
          overdue_at?: string | null
          overdue_pushed_at?: string | null
          pay_terms?: NonNullable<Json>
          reminded_on?: string | null
          sent_at?: string
          sign_by?: string
          signed_agreement_id?: string | null
          signed_at?: string | null
          starts_on?: string
          status?: string
          updated_at?: string
          worse?: boolean
        }
        Relationships: []
      }
      ai_feedback: {
        Row: {
          after: string | null
          before: string | null
          brief_id: string | null
          company_id: string
          created_at: string
          created_by: string | null
          format: string | null
          id: string
          kind: string
          note: string | null
          post_type: string | null
          role: string | null
          surface: string
        }
        ComputedFields: never
        Insert: {
          after?: string | null
          before?: string | null
          brief_id?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          format?: string | null
          id?: string
          kind: string
          note?: string | null
          post_type?: string | null
          role?: string | null
          surface?: string
        }
        Update: {
          after?: string | null
          before?: string | null
          brief_id?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          format?: string | null
          id?: string
          kind?: string
          note?: string | null
          post_type?: string | null
          role?: string | null
          surface?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_feedback_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_feedback_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_feedback_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_feedback_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_learnings: {
        Row: {
          active: boolean
          category: string
          company_id: string | null
          confidence: number
          created_at: string
          evidence_count: number
          examples: NonNullable<Json>
          id: string
          insight: string
          source_diff_ids: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          category: string
          company_id?: string | null
          confidence?: number
          created_at?: string
          evidence_count?: number
          examples?: NonNullable<Json>
          id?: string
          insight: string
          source_diff_ids?: string[]
          updated_at?: string
        }
        Update: {
          active?: boolean
          category?: string
          company_id?: string | null
          confidence?: number
          created_at?: string
          evidence_count?: number
          examples?: NonNullable<Json>
          id?: string
          insight?: string
          source_diff_ids?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_learnings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_runs: {
        Row: {
          cache_read_tokens: number
          cache_write_tokens: number
          company_id: string | null
          cost_usd: number | null
          created_at: string
          error: string | null
          id: string
          input_tokens: number
          latency_ms: number
          model: string
          output_tokens: number
          request_id: string | null
          stop_reason: string | null
          task: string
          tier: string
        }
        ComputedFields: never
        Insert: {
          cache_read_tokens?: number
          cache_write_tokens?: number
          company_id?: string | null
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          id?: string
          input_tokens?: number
          latency_ms: number
          model: string
          output_tokens?: number
          request_id?: string | null
          stop_reason?: string | null
          task: string
          tier: string
        }
        Update: {
          cache_read_tokens?: number
          cache_write_tokens?: number
          company_id?: string | null
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          id?: string
          input_tokens?: number
          latency_ms?: number
          model?: string
          output_tokens?: number
          request_id?: string | null
          stop_reason?: string | null
          task?: string
          tier?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      all_company_managers: {
        Row: {
          created_at: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          profile_id: string
        }
        Update: {
          created_at?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "all_company_managers_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "all_company_managers_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      applications: {
        Row: {
          answers: NonNullable<Json>
          chat: NonNullable<Json>
          company_id: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string | null
          full_name: string | null
          guest_id: string | null
          id: string
          kind: string
          status: string
          submitted_at: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          chat?: NonNullable<Json>
          company_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          email?: string | null
          full_name?: string | null
          guest_id?: string | null
          id?: string
          kind: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          answers?: NonNullable<Json>
          chat?: NonNullable<Json>
          company_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          email?: string | null
          full_name?: string | null
          guest_id?: string | null
          id?: string
          kind?: string
          status?: string
          submitted_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "applications_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_segment_edits: {
        Row: {
          assignment_id: string
          company_id: string
          overlay_style: Json | null
          overlay_text: string | null
          screenshot_width: number | null
          screenshot_x: number | null
          screenshot_y: number | null
          segment_id: string
          show_on_screen: boolean | null
          text_y: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          company_id: string
          overlay_style?: Json | null
          overlay_text?: string | null
          screenshot_width?: number | null
          screenshot_x?: number | null
          screenshot_y?: number | null
          segment_id: string
          show_on_screen?: boolean | null
          text_y?: number | null
          updated_at?: string
        }
        Update: {
          assignment_id?: string
          company_id?: string
          overlay_style?: Json | null
          overlay_text?: string | null
          screenshot_width?: number | null
          screenshot_x?: number | null
          screenshot_y?: number | null
          segment_id?: string
          show_on_screen?: boolean | null
          text_y?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_segment_edits_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_segment_edits_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_segment_edits_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "brief_segments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          agreement_id: string | null
          base_paid_cents: number
          bounty_amount_cents: number | null
          bounty_credited_at: string | null
          brief_id: string
          campaign_id: string | null
          caption: string | null
          company_id: string
          created_at: string | null
          creator_id: string
          id: string
          library_brief_id: string | null
          metrics: Json | null
          music_approved_at: string | null
          music_approved_by: string | null
          music_marked_by_creator_at: string | null
          paid_views: number
          pay_terms: Json | null
          post_day: string | null
          post_url: string | null
          publish_at: string | null
          publish_attempts: number
          publish_claimed_at: string | null
          publish_error: string | null
          scheduled_date: string
          slides_variant: Json | null
          slot_index: number
          status: string
          storage_cleaned_at: string | null
          submission_id: string | null
          task_id: string | null
          view_paid_cents: number
          assignment_post_pay: number | null
          post_pay_key: string | null
        }
        ComputedFields: "assignment_post_pay" | "post_pay_key"
        Insert: {
          agreement_id?: string | null
          base_paid_cents?: number
          bounty_amount_cents?: number | null
          bounty_credited_at?: string | null
          brief_id: string
          campaign_id?: string | null
          caption?: string | null
          company_id: string
          created_at?: string | null
          creator_id: string
          id?: string
          library_brief_id?: string | null
          metrics?: Json | null
          music_approved_at?: string | null
          music_approved_by?: string | null
          music_marked_by_creator_at?: string | null
          paid_views?: number
          pay_terms?: Json | null
          post_day?: string | null
          post_url?: string | null
          publish_at?: string | null
          publish_attempts?: number
          publish_claimed_at?: string | null
          publish_error?: string | null
          scheduled_date: string
          slides_variant?: Json | null
          slot_index?: number
          status?: string
          storage_cleaned_at?: string | null
          submission_id?: string | null
          task_id?: string | null
          view_paid_cents?: number
        }
        Update: {
          agreement_id?: string | null
          base_paid_cents?: number
          bounty_amount_cents?: number | null
          bounty_credited_at?: string | null
          brief_id?: string
          campaign_id?: string | null
          caption?: string | null
          company_id?: string
          created_at?: string | null
          creator_id?: string
          id?: string
          library_brief_id?: string | null
          metrics?: Json | null
          music_approved_at?: string | null
          music_approved_by?: string | null
          music_marked_by_creator_at?: string | null
          paid_views?: number
          pay_terms?: Json | null
          post_day?: string | null
          post_url?: string | null
          publish_at?: string | null
          publish_attempts?: number
          publish_claimed_at?: string | null
          publish_error?: string | null
          scheduled_date?: string
          slides_variant?: Json | null
          slot_index?: number
          status?: string
          storage_cleaned_at?: string | null
          submission_id?: string | null
          task_id?: string | null
          view_paid_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "assignments_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_library_brief_id_fkey"
            columns: ["library_brief_id"]
            isOneToOne: false
            referencedRelation: "library_briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_music_approved_by_fkey"
            columns: ["music_approved_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_music_approved_by_fkey"
            columns: ["music_approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "content_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      attribution_links: {
        Row: {
          assignment_id: string | null
          code: string
          company_id: string
          creator_id: string | null
          id: string
          task_id: string | null
          url: string | null
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          code: string
          company_id: string
          creator_id?: string | null
          id?: string
          task_id?: string | null
          url?: string | null
        }
        Update: {
          assignment_id?: string | null
          code?: string
          company_id?: string
          creator_id?: string | null
          id?: string
          task_id?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attribution_links_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_links_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_links_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_links_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attribution_links_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "content_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      auto_edit_replies: {
        Row: {
          assignment_id: string
          created_at: string
          reply: NonNullable<Json>
          request_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          created_at?: string
          reply: NonNullable<Json>
          request_id: string
          user_id: string
        }
        Update: {
          assignment_id?: string
          created_at?: string
          reply?: NonNullable<Json>
          request_id?: string
          user_id?: string
        }
        Relationships: []
      }
      brain_chunks: {
        Row: {
          company_id: string
          embedding: string | null
          id: string
          idx: number
          source_id: string
          text: string
          tsv: unknown
        }
        ComputedFields: never
        Insert: {
          company_id: string
          embedding?: string | null
          id?: string
          idx: number
          source_id: string
          text: string
          tsv?: never
        }
        Update: {
          company_id?: string
          embedding?: string | null
          id?: string
          idx?: number
          source_id?: string
          text?: string
          tsv?: never
        }
        Relationships: [
          {
            foreignKeyName: "brain_chunks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_chunks_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "brain_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_conflicts: {
        Row: {
          company_id: string
          detected_at: string
          entity_type: string
          fact_ids: string[]
          field: string
          id: string
          key: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          values: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          company_id: string
          detected_at?: string
          entity_type: string
          fact_ids: string[]
          field: string
          id?: string
          key: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          values?: NonNullable<Json>
        }
        Update: {
          company_id?: string
          detected_at?: string
          entity_type?: string
          fact_ids?: string[]
          field?: string
          id?: string
          key?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          values?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "brain_conflicts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_conflicts_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_conflicts_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_facts: {
        Row: {
          authority_tier: number
          company_id: string
          confidence: number
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          data: NonNullable<Json>
          embedding: string | null
          entity_type: string
          extracted_by: string
          freshness: string
          id: string
          key: string
          last_verified_at: string | null
          recheck_after: string | null
          search_text: string
          sources: NonNullable<Json>
          status: string
          supersedes: string | null
          title: string
          tsv: unknown
          updated_at: string
          usage: string
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          authority_tier?: number
          company_id: string
          confidence?: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          data?: NonNullable<Json>
          embedding?: string | null
          entity_type: string
          extracted_by?: string
          freshness?: string
          id?: string
          key: string
          last_verified_at?: string | null
          recheck_after?: string | null
          search_text?: string
          sources?: NonNullable<Json>
          status?: string
          supersedes?: string | null
          title: string
          tsv?: never
          updated_at?: string
          usage?: string
          valid_until?: string | null
        }
        Update: {
          authority_tier?: number
          company_id?: string
          confidence?: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          data?: NonNullable<Json>
          embedding?: string | null
          entity_type?: string
          extracted_by?: string
          freshness?: string
          id?: string
          key?: string
          last_verified_at?: string | null
          recheck_after?: string | null
          search_text?: string
          sources?: NonNullable<Json>
          status?: string
          supersedes?: string | null
          title?: string
          tsv?: never
          updated_at?: string
          usage?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brain_facts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_facts_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_facts_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_facts_supersedes_fkey"
            columns: ["supersedes"]
            isOneToOne: false
            referencedRelation: "brain_facts"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_features: {
        Row: {
          company_id: string
          created_at: string
          id: string
          idea_action: string
          idea_example: string
          idea_title: string
          name: string
          rank: number | null
          reason: string
          score: number | null
          screenshot_path: string
          sentence: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          idea_action?: string
          idea_example?: string
          idea_title?: string
          name?: string
          rank?: number | null
          reason?: string
          score?: number | null
          screenshot_path: string
          sentence: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          idea_action?: string
          idea_example?: string
          idea_title?: string
          name?: string
          rank?: number | null
          reason?: string
          score?: number | null
          screenshot_path?: string
          sentence?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brain_features_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_ingest: {
        Row: {
          company_id: string
          error: string | null
          finished_at: string | null
          inputs: NonNullable<Json>
          lease_until: string | null
          phase: string
          progress: NonNullable<Json>
          started_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          error?: string | null
          finished_at?: string | null
          inputs?: NonNullable<Json>
          lease_until?: string | null
          phase?: string
          progress?: NonNullable<Json>
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          error?: string | null
          finished_at?: string | null
          inputs?: NonNullable<Json>
          lease_until?: string | null
          phase?: string
          progress?: NonNullable<Json>
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brain_ingest_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_questions: {
        Row: {
          answer: string | null
          answered_at: string | null
          answered_by: string | null
          asked_by: string
          company_id: string
          created_at: string
          entity_type: string | null
          id: string
          question: string
          status: string
          why: string | null
        }
        ComputedFields: never
        Insert: {
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          asked_by: string
          company_id: string
          created_at?: string
          entity_type?: string | null
          id?: string
          question: string
          status?: string
          why?: string | null
        }
        Update: {
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          asked_by?: string
          company_id?: string
          created_at?: string
          entity_type?: string | null
          id?: string
          question?: string
          status?: string
          why?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brain_questions_answered_by_fkey"
            columns: ["answered_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_questions_answered_by_fkey"
            columns: ["answered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_questions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_sources: {
        Row: {
          authority_tier: number
          captured_at: string
          company_id: string
          content: string
          content_hash: string
          created_by: string | null
          extract_error: string | null
          extracted_at: string | null
          id: string
          kind: string
          meta: NonNullable<Json>
          title: string | null
          url: string | null
        }
        ComputedFields: never
        Insert: {
          authority_tier: number
          captured_at?: string
          company_id: string
          content: string
          content_hash: string
          created_by?: string | null
          extract_error?: string | null
          extracted_at?: string | null
          id?: string
          kind: string
          meta?: NonNullable<Json>
          title?: string | null
          url?: string | null
        }
        Update: {
          authority_tier?: number
          captured_at?: string
          company_id?: string
          content?: string
          content_hash?: string
          created_by?: string | null
          extract_error?: string | null
          extracted_at?: string | null
          id?: string
          kind?: string
          meta?: NonNullable<Json>
          title?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brain_sources_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_sources_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brain_sources_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brain_survey: {
        Row: {
          answers: NonNullable<Json>
          company_id: string
          completed_at: string | null
          snapshot: Json | null
          step: number
          suggestions: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          company_id: string
          completed_at?: string | null
          snapshot?: Json | null
          step?: number
          suggestions?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          answers?: NonNullable<Json>
          company_id?: string
          completed_at?: string | null
          snapshot?: Json | null
          step?: number
          suggestions?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brain_survey_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_docs: {
        Row: {
          company_id: string
          content: string
          human_edited: boolean
          id: string
          kind: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          content?: string
          human_edited?: boolean
          id?: string
          kind: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          content?: string
          human_edited?: boolean
          id?: string
          kind?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_docs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_profiles: {
        Row: {
          audience: string | null
          banned_phrases: string[]
          buying_path: string | null
          company_id: string
          content_pillars: Json | null
          hashtag_bank: string[]
          id: string
          product_type: string
          products: Json | null
          source_urls: string[] | null
          sourcing: NonNullable<Json>
          tone: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          audience?: string | null
          banned_phrases?: string[]
          buying_path?: string | null
          company_id: string
          content_pillars?: Json | null
          hashtag_bank?: string[]
          id?: string
          product_type?: string
          products?: Json | null
          source_urls?: string[] | null
          sourcing?: NonNullable<Json>
          tone?: string | null
          updated_at?: string | null
        }
        Update: {
          audience?: string | null
          banned_phrases?: string[]
          buying_path?: string | null
          company_id?: string
          content_pillars?: Json | null
          hashtag_bank?: string[]
          id?: string
          product_type?: string
          products?: Json | null
          source_urls?: string[] | null
          sourcing?: NonNullable<Json>
          tone?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_ai_snapshots: {
        Row: {
          brief_id: string
          company_id: string
          created_at: string
          created_by: string | null
          generation_id: string | null
          id: string
          post_type_key: string | null
          snapshot: NonNullable<Json>
          source_kind: string
        }
        ComputedFields: never
        Insert: {
          brief_id: string
          company_id: string
          created_at?: string
          created_by?: string | null
          generation_id?: string | null
          id?: string
          post_type_key?: string | null
          snapshot: NonNullable<Json>
          source_kind: string
        }
        Update: {
          brief_id?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          generation_id?: string | null
          id?: string
          post_type_key?: string | null
          snapshot?: NonNullable<Json>
          source_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "brief_ai_snapshots_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: true
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_ai_snapshots_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_ai_snapshots_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_ai_snapshots_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_edit_diffs: {
        Row: {
          brief_id: string
          campaign_id: string | null
          changed_fields: string[]
          company_id: string
          created_at: string
          diff: NonNullable<Json>
          edit_ratio: number
          final_snapshot: NonNullable<Json>
          global_learned_at: string | null
          id: string
          learned_at: string | null
          post_type_key: string | null
          published_at: string
          snapshot_id: string
          source_kind: string
        }
        ComputedFields: never
        Insert: {
          brief_id: string
          campaign_id?: string | null
          changed_fields?: string[]
          company_id: string
          created_at?: string
          diff: NonNullable<Json>
          edit_ratio?: number
          final_snapshot: NonNullable<Json>
          global_learned_at?: string | null
          id?: string
          learned_at?: string | null
          post_type_key?: string | null
          published_at?: string
          snapshot_id: string
          source_kind: string
        }
        Update: {
          brief_id?: string
          campaign_id?: string | null
          changed_fields?: string[]
          company_id?: string
          created_at?: string
          diff?: NonNullable<Json>
          edit_ratio?: number
          final_snapshot?: NonNullable<Json>
          global_learned_at?: string | null
          id?: string
          learned_at?: string | null
          post_type_key?: string | null
          published_at?: string
          snapshot_id?: string
          source_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "brief_edit_diffs_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: true
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_edit_diffs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_edit_diffs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_edit_diffs_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "brief_ai_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_import_posts: {
        Row: {
          import_id: string
          index: number
          post: NonNullable<Json>
          result: Json | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          import_id: string
          index: number
          post: NonNullable<Json>
          result?: Json | null
          status?: string
          updated_at?: string
        }
        Update: {
          import_id?: string
          index?: number
          post?: NonNullable<Json>
          result?: Json | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brief_import_posts_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "brief_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_imports: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          done_at: string | null
          error: string | null
          id: string
          name: string | null
          plan: NonNullable<Json>
          skipped: NonNullable<Json>
          sources: NonNullable<Json>
          status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          error?: string | null
          id?: string
          name?: string | null
          plan: NonNullable<Json>
          skipped?: NonNullable<Json>
          sources?: NonNullable<Json>
          status?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          error?: string | null
          id?: string
          name?: string | null
          plan?: NonNullable<Json>
          skipped?: NonNullable<Json>
          sources?: NonNullable<Json>
          status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brief_imports_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_imports_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_imports_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_segments: {
        Row: {
          brief_id: string
          company_id: string
          created_at: string
          id: string
          kind: string
          layout: string
          overlay_style: NonNullable<Json>
          overlay_text: string | null
          screenshot_url: string | null
          screenshot_width: number | null
          screenshot_x: number | null
          screenshot_y: number | null
          show_on_screen: boolean
          slot_index: number
          talking_point_index: number | null
          text_y: number | null
        }
        ComputedFields: never
        Insert: {
          brief_id: string
          company_id: string
          created_at?: string
          id?: string
          kind: string
          layout?: string
          overlay_style?: NonNullable<Json>
          overlay_text?: string | null
          screenshot_url?: string | null
          screenshot_width?: number | null
          screenshot_x?: number | null
          screenshot_y?: number | null
          show_on_screen?: boolean
          slot_index: number
          talking_point_index?: number | null
          text_y?: number | null
        }
        Update: {
          brief_id?: string
          company_id?: string
          created_at?: string
          id?: string
          kind?: string
          layout?: string
          overlay_style?: NonNullable<Json>
          overlay_text?: string | null
          screenshot_url?: string | null
          screenshot_width?: number | null
          screenshot_x?: number | null
          screenshot_y?: number | null
          show_on_screen?: boolean
          slot_index?: number
          talking_point_index?: number | null
          text_y?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "brief_segments_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_segments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_templates: {
        Row: {
          action: string
          company_id: string
          created_at: string
          description: string
          example: string
          feature_id: string | null
          format: string
          id: string
          phrase: string
          sort_order: number
          title: string
          type_label: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          action: string
          company_id: string
          created_at?: string
          description: string
          example: string
          feature_id?: string | null
          format: string
          id?: string
          phrase?: string
          sort_order?: number
          title: string
          type_label?: string
          week_start: string
        }
        Update: {
          action?: string
          company_id?: string
          created_at?: string
          description?: string
          example?: string
          feature_id?: string | null
          format?: string
          id?: string
          phrase?: string
          sort_order?: number
          title?: string
          type_label?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "brief_templates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_templates_feature_id_fkey"
            columns: ["feature_id"]
            isOneToOne: false
            referencedRelation: "brain_features"
            referencedColumns: ["id"]
          },
        ]
      }
      brief_validations: {
        Row: {
          attempt: number
          brief_id: string | null
          company_id: string
          created_at: string
          failures: NonNullable<Json>
          generation_id: string
          id: string
          passed: boolean
          warnings: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          brief_id?: string | null
          company_id: string
          created_at?: string
          failures?: NonNullable<Json>
          generation_id: string
          id?: string
          passed: boolean
          warnings?: NonNullable<Json>
        }
        Update: {
          attempt?: number
          brief_id?: string | null
          company_id?: string
          created_at?: string
          failures?: NonNullable<Json>
          generation_id?: string
          id?: string
          passed?: boolean
          warnings?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "brief_validations_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brief_validations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      briefs: {
        Row: {
          archived_at: string | null
          caption: string | null
          company_id: string
          created_at: string | null
          created_by: string | null
          creator_note: string | null
          cta: string | null
          cta_feature_id: string | null
          example_transcript: string | null
          example_url: string | null
          format: string
          generation_id: string | null
          hashtags: string[]
          hook: string | null
          hook_options: NonNullable<Json>
          id: string
          kill_reason: string | null
          kind: string | null
          library_item_id: string | null
          open: Json | null
          point_count: number | null
          post_type_id: string | null
          review_result: Json | null
          reviewed_at: string | null
          script: string | null
          search_phrase: string | null
          slides: NonNullable<Json>
          status: string
          story: Json | null
          subtitles: boolean
          subtitles_y: number
          talking_points: NonNullable<Json>
          target_words: number
          text_overlay: NonNullable<Json>
          title: string
          why_it_works: string | null
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          caption?: string | null
          company_id: string
          created_at?: string | null
          created_by?: string | null
          creator_note?: string | null
          cta?: string | null
          cta_feature_id?: string | null
          example_transcript?: string | null
          example_url?: string | null
          format?: string
          generation_id?: string | null
          hashtags?: string[]
          hook?: string | null
          hook_options?: NonNullable<Json>
          id?: string
          kill_reason?: string | null
          kind?: string | null
          library_item_id?: string | null
          open?: Json | null
          point_count?: number | null
          post_type_id?: string | null
          review_result?: Json | null
          reviewed_at?: string | null
          script?: string | null
          search_phrase?: string | null
          slides?: NonNullable<Json>
          status?: string
          story?: Json | null
          subtitles?: boolean
          subtitles_y?: number
          talking_points?: NonNullable<Json>
          target_words?: number
          text_overlay?: NonNullable<Json>
          title: string
          why_it_works?: string | null
        }
        Update: {
          archived_at?: string | null
          caption?: string | null
          company_id?: string
          created_at?: string | null
          created_by?: string | null
          creator_note?: string | null
          cta?: string | null
          cta_feature_id?: string | null
          example_transcript?: string | null
          example_url?: string | null
          format?: string
          generation_id?: string | null
          hashtags?: string[]
          hook?: string | null
          hook_options?: NonNullable<Json>
          id?: string
          kill_reason?: string | null
          kind?: string | null
          library_item_id?: string | null
          open?: Json | null
          point_count?: number | null
          post_type_id?: string | null
          review_result?: Json | null
          reviewed_at?: string | null
          script?: string | null
          search_phrase?: string | null
          slides?: NonNullable<Json>
          status?: string
          story?: Json | null
          subtitles?: boolean
          subtitles_y?: number
          talking_points?: NonNullable<Json>
          target_words?: number
          text_overlay?: NonNullable<Json>
          title?: string
          why_it_works?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "briefs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "briefs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "briefs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "briefs_cta_feature_id_fkey"
            columns: ["cta_feature_id"]
            isOneToOne: false
            referencedRelation: "product_features"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "briefs_library_item_id_fkey"
            columns: ["library_item_id"]
            isOneToOne: false
            referencedRelation: "library_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "briefs_post_type_id_fkey"
            columns: ["post_type_id"]
            isOneToOne: false
            referencedRelation: "post_types"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_briefs: {
        Row: {
          brief_id: string
          campaign_id: string
          company_id: string
          created_at: string | null
          pinned_day: number | null
          position: number | null
        }
        ComputedFields: never
        Insert: {
          brief_id: string
          campaign_id: string
          company_id: string
          created_at?: string | null
          pinned_day?: number | null
          position?: number | null
        }
        Update: {
          brief_id?: string
          campaign_id?: string
          company_id?: string
          created_at?: string | null
          pinned_day?: number | null
          position?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "campaign_briefs_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_briefs_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_briefs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_term_changes: {
        Row: {
          after: NonNullable<Json>
          before: NonNullable<Json>
          changed_by: string | null
          company_id: string
          contract_version: number | null
          created_at: string
          id: string
          lines: NonNullable<Json>
          listing_id: string
          request_id: string | null
          sign_by: string
          starts_on: string
          via: string
          worse: boolean
        }
        ComputedFields: never
        Insert: {
          after: NonNullable<Json>
          before: NonNullable<Json>
          changed_by?: string | null
          company_id: string
          contract_version?: number | null
          created_at?: string
          id?: string
          lines?: NonNullable<Json>
          listing_id: string
          request_id?: string | null
          sign_by: string
          starts_on: string
          via?: string
          worse?: boolean
        }
        Update: {
          after?: NonNullable<Json>
          before?: NonNullable<Json>
          changed_by?: string | null
          company_id?: string
          contract_version?: number | null
          created_at?: string
          id?: string
          lines?: NonNullable<Json>
          listing_id?: string
          request_id?: string | null
          sign_by?: string
          starts_on?: string
          via?: string
          worse?: boolean
        }
        Relationships: []
      }
      campaigns: {
        Row: {
          company_id: string
          created_at: string | null
          drop_date: string | null
          ends_on: string | null
          goal: string | null
          id: string
          name: string
          notified_at: string | null
          notify_at: string | null
          published_at: string | null
          slideshow_target: number
          starts_on: string | null
          status: string
          type_split: NonNullable<Json>
          video_target: number
          week_started_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string | null
          drop_date?: string | null
          ends_on?: string | null
          goal?: string | null
          id?: string
          name: string
          notified_at?: string | null
          notify_at?: string | null
          published_at?: string | null
          slideshow_target?: number
          starts_on?: string | null
          status?: string
          type_split?: NonNullable<Json>
          video_target?: number
          week_started_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string | null
          drop_date?: string | null
          ends_on?: string | null
          goal?: string | null
          id?: string
          name?: string
          notified_at?: string | null
          notify_at?: string | null
          published_at?: string | null
          slideshow_target?: number
          starts_on?: string | null
          status?: string
          type_split?: NonNullable<Json>
          video_target?: number
          week_started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_mutes: {
        Row: {
          chat_id: string | null
          company_id: string
          created_at: string
          creator_id: string | null
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          chat_id?: string | null
          company_id: string
          created_at?: string
          creator_id?: string | null
          profile_id: string
        }
        Update: {
          chat_id?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string | null
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_mutes_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "manager_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_mutes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_mutes_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_mutes_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_mutes_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_mutes_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      claims: {
        Row: {
          audience_segment: string | null
          calendar_event_id: string | null
          claim: string
          company_id: string
          confidence: number | null
          contradicts: string | null
          created_at: string | null
          id: string
          last_used_at: string | null
          proof: string | null
          saturation_score: number | null
          source: string
          status: string
        }
        ComputedFields: never
        Insert: {
          audience_segment?: string | null
          calendar_event_id?: string | null
          claim: string
          company_id: string
          confidence?: number | null
          contradicts?: string | null
          created_at?: string | null
          id?: string
          last_used_at?: string | null
          proof?: string | null
          saturation_score?: number | null
          source: string
          status: string
        }
        Update: {
          audience_segment?: string | null
          calendar_event_id?: string | null
          claim?: string
          company_id?: string
          confidence?: number | null
          contradicts?: string | null
          created_at?: string | null
          id?: string
          last_used_at?: string | null
          proof?: string | null
          saturation_score?: number | null
          source?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "claims_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      client_errors: {
        Row: {
          build: string | null
          created_at: string
          fatal: boolean
          id: string
          message: string
          platform: string | null
          route: string | null
          runtime_version: string | null
          stack: string | null
          update_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          build?: string | null
          created_at?: string
          fatal?: boolean
          id?: string
          message: string
          platform?: string | null
          route?: string | null
          runtime_version?: string | null
          stack?: string | null
          update_id?: string | null
          user_id?: string | null
        }
        Update: {
          build?: string | null
          created_at?: string
          fatal?: boolean
          id?: string
          message?: string
          platform?: string | null
          route?: string | null
          runtime_version?: string | null
          stack?: string | null
          update_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      companies: {
        Row: {
          admin_role: string | null
          created_at: string | null
          creator_count: number
          creator_link_code: string | null
          does_ugc: boolean
          id: string
          intake: NonNullable<Json>
          join_slug: string | null
          logo_path: string | null
          manager_count: number
          name: string
          onboarded_at: string | null
          onboarding_chat: NonNullable<Json>
          onboarding_options: NonNullable<Json>
          payout_test_mode: boolean
          payouts_enabled: boolean
          self_is_manager: boolean
          settings: Json | null
          slug: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          admin_role?: string | null
          created_at?: string | null
          creator_count?: number
          creator_link_code?: string | null
          does_ugc?: boolean
          id?: string
          intake?: NonNullable<Json>
          join_slug?: string | null
          logo_path?: string | null
          manager_count?: number
          name: string
          onboarded_at?: string | null
          onboarding_chat?: NonNullable<Json>
          onboarding_options?: NonNullable<Json>
          payout_test_mode?: boolean
          payouts_enabled?: boolean
          self_is_manager?: boolean
          settings?: Json | null
          slug: string
          website?: string | null
        }
        Update: {
          admin_role?: string | null
          created_at?: string | null
          creator_count?: number
          creator_link_code?: string | null
          does_ugc?: boolean
          id?: string
          intake?: NonNullable<Json>
          join_slug?: string | null
          logo_path?: string | null
          manager_count?: number
          name?: string
          onboarded_at?: string | null
          onboarding_chat?: NonNullable<Json>
          onboarding_options?: NonNullable<Json>
          payout_test_mode?: boolean
          payouts_enabled?: boolean
          self_is_manager?: boolean
          settings?: Json | null
          slug?: string
          website?: string | null
        }
        Relationships: []
      }
      company_activity: {
        Row: {
          bumped_at: string
          company_id: string
          kind: string
        }
        ComputedFields: never
        Insert: {
          bumped_at?: string
          company_id: string
          kind: string
        }
        Update: {
          bumped_at?: string
          company_id?: string
          kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_activity_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_ai_caps: {
        Row: {
          cap_usd: number
          company_id: string
          note: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cap_usd: number
          company_id: string
          note?: string | null
          updated_at?: string
        }
        Update: {
          cap_usd?: number
          company_id?: string
          note?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_ai_caps_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_billing: {
        Row: {
          auto_top_up: boolean
          bank_last4: string | null
          bank_name: string | null
          billing_simulated: boolean
          budget_next_invoice_at: string | null
          budget_reminded_at: string | null
          card_brand: string | null
          card_last4: string | null
          company_id: string
          credit_balance_cents: number
          monthly_budget_cents: number
          offer_plan: string | null
          offer_sent_at: string | null
          payouts_enabled: boolean
          stripe_account_id: string | null
          stripe_budget_subscription_id: string | null
          stripe_connected: boolean
          stripe_connected_at: string | null
          stripe_customer_id: string | null
          stripe_payment_method_id: string | null
          stripe_subscription_id: string | null
          subscription_plan: string | null
          subscription_price_cents: number | null
          subscription_renews_at: string | null
          subscription_status: string
          updated_at: string
          weekly_budget_cents: number
        }
        ComputedFields: never
        Insert: {
          auto_top_up?: boolean
          bank_last4?: string | null
          bank_name?: string | null
          billing_simulated?: boolean
          budget_next_invoice_at?: string | null
          budget_reminded_at?: string | null
          card_brand?: string | null
          card_last4?: string | null
          company_id: string
          credit_balance_cents?: number
          monthly_budget_cents?: number
          offer_plan?: string | null
          offer_sent_at?: string | null
          payouts_enabled?: boolean
          stripe_account_id?: string | null
          stripe_budget_subscription_id?: string | null
          stripe_connected?: boolean
          stripe_connected_at?: string | null
          stripe_customer_id?: string | null
          stripe_payment_method_id?: string | null
          stripe_subscription_id?: string | null
          subscription_plan?: string | null
          subscription_price_cents?: number | null
          subscription_renews_at?: string | null
          subscription_status?: string
          updated_at?: string
          weekly_budget_cents?: number
        }
        Update: {
          auto_top_up?: boolean
          bank_last4?: string | null
          bank_name?: string | null
          billing_simulated?: boolean
          budget_next_invoice_at?: string | null
          budget_reminded_at?: string | null
          card_brand?: string | null
          card_last4?: string | null
          company_id?: string
          credit_balance_cents?: number
          monthly_budget_cents?: number
          offer_plan?: string | null
          offer_sent_at?: string | null
          payouts_enabled?: boolean
          stripe_account_id?: string | null
          stripe_budget_subscription_id?: string | null
          stripe_connected?: boolean
          stripe_connected_at?: string | null
          stripe_customer_id?: string | null
          stripe_payment_method_id?: string | null
          stripe_subscription_id?: string | null
          subscription_plan?: string | null
          subscription_price_cents?: number | null
          subscription_renews_at?: string | null
          subscription_status?: string
          updated_at?: string
          weekly_budget_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "company_billing_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_budget_invoices: {
        Row: {
          amount_cents: number
          budget_cents: number
          company_id: string
          created_at: string
          error: string | null
          fee_cents: number
          fee_waived: boolean
          id: string
          leftover_cents: number
          period_start: string
          status: string
          stripe_invoice_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number
          budget_cents: number
          company_id: string
          created_at?: string
          error?: string | null
          fee_cents?: number
          fee_waived?: boolean
          id?: string
          leftover_cents?: number
          period_start: string
          status?: string
          stripe_invoice_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          budget_cents?: number
          company_id?: string
          created_at?: string
          error?: string | null
          fee_cents?: number
          fee_waived?: boolean
          id?: string
          leftover_cents?: number
          period_start?: string
          status?: string
          stripe_invoice_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_budget_invoices_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_credit_ledger: {
        Row: {
          amount_cents: number
          assignment_id: string | null
          company_id: string
          created_at: string
          creator_id: string | null
          fee_cents: number | null
          gross_cents: number | null
          id: string
          kind: string
          note: string | null
          stripe_checkout_session_id: string | null
          stripe_invoice_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          assignment_id?: string | null
          company_id: string
          created_at?: string
          creator_id?: string | null
          fee_cents?: number | null
          gross_cents?: number | null
          id?: string
          kind: string
          note?: string | null
          stripe_checkout_session_id?: string | null
          stripe_invoice_id?: string | null
        }
        Update: {
          amount_cents?: number
          assignment_id?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string | null
          fee_cents?: number | null
          gross_cents?: number | null
          id?: string
          kind?: string
          note?: string | null
          stripe_checkout_session_id?: string | null
          stripe_invoice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_credit_ledger_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_credit_ledger_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_credit_ledger_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_credit_ledger_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      company_invites: {
        Row: {
          accepted_at: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          invited_name: string | null
          permissions: NonNullable<Json>
          role: string
          token: string
          via_link: boolean
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          company_id: string
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          invited_name?: string | null
          permissions?: NonNullable<Json>
          role?: string
          token?: string
          via_link?: boolean
        }
        Update: {
          accepted_at?: string | null
          company_id?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          invited_name?: string | null
          permissions?: NonNullable<Json>
          role?: string
          token?: string
          via_link?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "company_invites_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_invites_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_invites_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      company_leads: {
        Row: {
          answers: NonNullable<Json>
          call_booked_at: string | null
          company: string | null
          company_id: string | null
          created_at: string
          email: string | null
          finished_at: string | null
          id: string
          invited_at: string | null
          name: string | null
          note: string | null
          role: string | null
          status: string
          subscribed_at: string | null
          updated_at: string
          user_agent: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          call_booked_at?: string | null
          company?: string | null
          company_id?: string | null
          created_at?: string
          email?: string | null
          finished_at?: string | null
          id?: string
          invited_at?: string | null
          name?: string | null
          note?: string | null
          role?: string | null
          status?: string
          subscribed_at?: string | null
          updated_at?: string
          user_agent?: string | null
          website?: string | null
        }
        Update: {
          answers?: NonNullable<Json>
          call_booked_at?: string | null
          company?: string | null
          company_id?: string | null
          created_at?: string
          email?: string | null
          finished_at?: string | null
          id?: string
          invited_at?: string | null
          name?: string | null
          note?: string | null
          role?: string | null
          status?: string
          subscribed_at?: string | null
          updated_at?: string
          user_agent?: string | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_leads_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_members: {
        Row: {
          can_create: boolean
          company_id: string
          created_at: string
          last_active_at: string | null
          permissions: NonNullable<Json>
          profile_id: string
          removed_at: string | null
          role: string
        }
        ComputedFields: never
        Insert: {
          can_create?: boolean
          company_id: string
          created_at?: string
          last_active_at?: string | null
          permissions?: NonNullable<Json>
          profile_id: string
          removed_at?: string | null
          role?: string
        }
        Update: {
          can_create?: boolean
          company_id?: string
          created_at?: string
          last_active_at?: string | null
          permissions?: NonNullable<Json>
          profile_id?: string
          removed_at?: string | null
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      company_payout_runs: {
        Row: {
          charged_cents: number
          company_id: string
          created_at: string
          creators_paid: number
          error: string | null
          id: string
          period_end: string
          period_start: string
          status: string
          stripe_payment_intent_id: string | null
        }
        ComputedFields: never
        Insert: {
          charged_cents?: number
          company_id: string
          created_at?: string
          creators_paid?: number
          error?: string | null
          id?: string
          period_end: string
          period_start: string
          status?: string
          stripe_payment_intent_id?: string | null
        }
        Update: {
          charged_cents?: number
          company_id?: string
          created_at?: string
          creators_paid?: number
          error?: string | null
          id?: string
          period_end?: string
          period_start?: string
          status?: string
          stripe_payment_intent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_payout_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_research: {
        Row: {
          company_id: string
          error: string | null
          finished_at: string | null
          playbook: Json | null
          profile: Json | null
          sources: NonNullable<Json>
          stage: string | null
          started_at: string | null
          status: string
          updated_at: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          error?: string | null
          finished_at?: string | null
          playbook?: Json | null
          profile?: Json | null
          sources?: NonNullable<Json>
          stage?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          website?: string | null
        }
        Update: {
          company_id?: string
          error?: string | null
          finished_at?: string | null
          playbook?: Json | null
          profile?: Json | null
          sources?: NonNullable<Json>
          stage?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_research_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_signup_sources: {
        Row: {
          company_id: string
          connected_at: string | null
          created_at: string
          last_error: string | null
          last_event_at: string | null
          project_name: string | null
          project_ref: string | null
          projects: Json | null
          sync_paused: boolean
          token: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          connected_at?: string | null
          created_at?: string
          last_error?: string | null
          last_event_at?: string | null
          project_name?: string | null
          project_ref?: string | null
          projects?: Json | null
          sync_paused?: boolean
          token: string
        }
        Update: {
          company_id?: string
          connected_at?: string | null
          created_at?: string
          last_error?: string | null
          last_event_at?: string | null
          project_name?: string | null
          project_ref?: string | null
          projects?: Json | null
          sync_paused?: boolean
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_signup_sources_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      company_unpaid_creators: {
        Row: {
          company_id: string
          created_at: string
          creator_id: string | null
          full_name: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          creator_id?: string | null
          full_name?: string | null
          id?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          creator_id?: string | null
          full_name?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_unpaid_creators_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_unpaid_creators_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_unpaid_creators_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      content_reports: {
        Row: {
          company_id: string | null
          created_at: string
          excerpt: string | null
          id: string
          kind: string
          reason: string
          reporter_id: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          target_id: string
          target_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          excerpt?: string | null
          id?: string
          kind: string
          reason: string
          reporter_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          target_id: string
          target_user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          excerpt?: string | null
          id?: string
          kind?: string
          reason?: string
          reporter_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          target_id?: string
          target_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_reports_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_reports_target_user_id_fkey"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      content_tasks: {
        Row: {
          assigned_to: string | null
          audio_direction: string | null
          brief: string | null
          campaign_id: string | null
          caption: string | null
          claim_id: string | null
          company_id: string
          created_at: string | null
          created_by: string | null
          cta_keyword: string | null
          due_date: string | null
          estimated_seconds: number | null
          feedback: number | null
          feedback_reason: string | null
          filter_flags: string[]
          format: string
          format_id: string | null
          generation_meta: Json | null
          hashtags: string[] | null
          hook: string | null
          hook_variants: Json | null
          id: string
          image_direction: Json | null
          inspiration_trend_id: string | null
          kill_reason: string | null
          original_draft: Json | null
          pinned_comment: string | null
          planning_status: string
          platforms: string[] | null
          plug: boolean
          reject_reason: string | null
          scheduled_for: string | null
          script: string | null
          search_phrase: string | null
          shot_list: Json | null
          slides: Json | null
          slot_fills: Json | null
          slot_index: number
          status: string | null
          target_length_sec: number | null
          title: string
          weekly_batch_id: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          audio_direction?: string | null
          brief?: string | null
          campaign_id?: string | null
          caption?: string | null
          claim_id?: string | null
          company_id: string
          created_at?: string | null
          created_by?: string | null
          cta_keyword?: string | null
          due_date?: string | null
          estimated_seconds?: number | null
          feedback?: number | null
          feedback_reason?: string | null
          filter_flags?: string[]
          format?: string
          format_id?: string | null
          generation_meta?: Json | null
          hashtags?: string[] | null
          hook?: string | null
          hook_variants?: Json | null
          id?: string
          image_direction?: Json | null
          inspiration_trend_id?: string | null
          kill_reason?: string | null
          original_draft?: Json | null
          pinned_comment?: string | null
          planning_status: string
          platforms?: string[] | null
          plug?: boolean
          reject_reason?: string | null
          scheduled_for?: string | null
          script?: string | null
          search_phrase?: string | null
          shot_list?: Json | null
          slides?: Json | null
          slot_fills?: Json | null
          slot_index?: number
          status?: string | null
          target_length_sec?: number | null
          title: string
          weekly_batch_id?: string | null
        }
        Update: {
          assigned_to?: string | null
          audio_direction?: string | null
          brief?: string | null
          campaign_id?: string | null
          caption?: string | null
          claim_id?: string | null
          company_id?: string
          created_at?: string | null
          created_by?: string | null
          cta_keyword?: string | null
          due_date?: string | null
          estimated_seconds?: number | null
          feedback?: number | null
          feedback_reason?: string | null
          filter_flags?: string[]
          format?: string
          format_id?: string | null
          generation_meta?: Json | null
          hashtags?: string[] | null
          hook?: string | null
          hook_variants?: Json | null
          id?: string
          image_direction?: Json | null
          inspiration_trend_id?: string | null
          kill_reason?: string | null
          original_draft?: Json | null
          pinned_comment?: string | null
          planning_status?: string
          platforms?: string[] | null
          plug?: boolean
          reject_reason?: string | null
          scheduled_for?: string | null
          script?: string | null
          search_phrase?: string | null
          shot_list?: Json | null
          slides?: Json | null
          slot_fills?: Json | null
          slot_index?: number
          status?: string | null
          target_length_sec?: number | null
          title?: string
          weekly_batch_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_tasks_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_claim_id_fkey"
            columns: ["claim_id"]
            isOneToOne: false
            referencedRelation: "claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_format_id_fkey"
            columns: ["format_id"]
            isOneToOne: false
            referencedRelation: "formats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_inspiration_trend_id_fkey"
            columns: ["inspiration_trend_id"]
            isOneToOne: false
            referencedRelation: "trend_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_tasks_weekly_batch_id_fkey"
            columns: ["weekly_batch_id"]
            isOneToOne: false
            referencedRelation: "weekly_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      conversion_daily: {
        Row: {
          company_id: string
          creator_id: string | null
          day: string
          free_trials: number
          id: string
          new_accounts: number
          sales_cents: number
          sales_count: number
          synced_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          creator_id?: string | null
          day: string
          free_trials?: number
          id?: string
          new_accounts?: number
          sales_cents?: number
          sales_count?: number
          synced_at?: string
        }
        Update: {
          company_id?: string
          creator_id?: string | null
          day?: string
          free_trials?: number
          id?: string
          new_accounts?: number
          sales_cents?: number
          sales_count?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversion_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversion_daily_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversion_daily_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_accounts: {
        Row: {
          company_id: string
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision: Json | null
          id: string
          instagram_handle: string | null
          instagram_recording_path: string | null
          instagram_screenshot_path: string | null
          reason: string | null
          status: string
          tiktok_handle: string | null
          tiktok_recording_path: string | null
          tiktok_screenshot_path: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          creator_id: string
          decided_at?: string | null
          decided_by?: string | null
          decision?: Json | null
          id?: string
          instagram_handle?: string | null
          instagram_recording_path?: string | null
          instagram_screenshot_path?: string | null
          reason?: string | null
          status?: string
          tiktok_handle?: string | null
          tiktok_recording_path?: string | null
          tiktok_screenshot_path?: string | null
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          creator_id?: string
          decided_at?: string | null
          decided_by?: string | null
          decision?: Json | null
          id?: string
          instagram_handle?: string | null
          instagram_recording_path?: string | null
          instagram_screenshot_path?: string | null
          reason?: string | null
          status?: string
          tiktok_handle?: string | null
          tiktok_recording_path?: string | null
          tiktok_screenshot_path?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_accounts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_accounts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_accounts_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_accounts_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_bank_setup: {
        Row: {
          created_at: string
          creator_id: string
          mercury_invite_id: string | null
          mercury_invite_reminder_sent_at: string | null
          mercury_invite_sent_at: string | null
          mercury_invite_status: string
          mercury_onboarded_at: string | null
          mercury_onboarding_url: string | null
          mercury_recipient_id: string | null
          mercury_w9_status: string
          payout_rail: string
          payout_ready: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          creator_id: string
          mercury_invite_id?: string | null
          mercury_invite_reminder_sent_at?: string | null
          mercury_invite_sent_at?: string | null
          mercury_invite_status?: string
          mercury_onboarded_at?: string | null
          mercury_onboarding_url?: string | null
          mercury_recipient_id?: string | null
          mercury_w9_status?: string
          payout_rail?: string
          payout_ready?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          creator_id?: string
          mercury_invite_id?: string | null
          mercury_invite_reminder_sent_at?: string | null
          mercury_invite_sent_at?: string | null
          mercury_invite_status?: string
          mercury_onboarded_at?: string | null
          mercury_onboarding_url?: string | null
          mercury_recipient_id?: string | null
          mercury_w9_status?: string
          payout_rail?: string
          payout_ready?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_bank_setup_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: true
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_bank_setup_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_legal: {
        Row: {
          address_line1: string | null
          address_line2: string | null
          attested_at: string | null
          city: string | null
          completed_at: string | null
          country: string
          created_at: string
          date_of_birth: string | null
          identity_error: string | null
          identity_name_match: boolean | null
          identity_session_id: string | null
          identity_status: string
          identity_verified_at: string | null
          legal_first_name: string | null
          legal_last_name: string | null
          postal_code: string | null
          region: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address_line1?: string | null
          address_line2?: string | null
          attested_at?: string | null
          city?: string | null
          completed_at?: string | null
          country: string
          created_at?: string
          date_of_birth?: string | null
          identity_error?: string | null
          identity_name_match?: boolean | null
          identity_session_id?: string | null
          identity_status?: string
          identity_verified_at?: string | null
          legal_first_name?: string | null
          legal_last_name?: string | null
          postal_code?: string | null
          region?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          address_line1?: string | null
          address_line2?: string | null
          attested_at?: string | null
          city?: string | null
          completed_at?: string | null
          country?: string
          created_at?: string
          date_of_birth?: string | null
          identity_error?: string | null
          identity_name_match?: boolean | null
          identity_session_id?: string | null
          identity_status?: string
          identity_verified_at?: string | null
          legal_first_name?: string | null
          legal_last_name?: string | null
          postal_code?: string | null
          region?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_legal_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_legal_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_profiles: {
        Row: {
          best_campaign: string | null
          bio: string | null
          birth_year: number | null
          campaigns_done: string | null
          country: string | null
          created_at: string
          experience: string | null
          found_via: string | null
          gender: string | null
          instagram: string | null
          instagram_followers: number | null
          languages: string[]
          linkedin: string | null
          listed: boolean
          location: string | null
          niches: string[]
          on_camera: string | null
          portfolio: NonNullable<Json>
          styles: string[]
          tiktok: string | null
          tiktok_followers: number | null
          updated_at: string
          user_id: string
          weekly_capacity: string | null
          x: string | null
          youtube: string | null
          youtube_followers: number | null
        }
        ComputedFields: never
        Insert: {
          best_campaign?: string | null
          bio?: string | null
          birth_year?: number | null
          campaigns_done?: string | null
          country?: string | null
          created_at?: string
          experience?: string | null
          found_via?: string | null
          gender?: string | null
          instagram?: string | null
          instagram_followers?: number | null
          languages?: string[]
          linkedin?: string | null
          listed?: boolean
          location?: string | null
          niches?: string[]
          on_camera?: string | null
          portfolio?: NonNullable<Json>
          styles?: string[]
          tiktok?: string | null
          tiktok_followers?: number | null
          updated_at?: string
          user_id: string
          weekly_capacity?: string | null
          x?: string | null
          youtube?: string | null
          youtube_followers?: number | null
        }
        Update: {
          best_campaign?: string | null
          bio?: string | null
          birth_year?: number | null
          campaigns_done?: string | null
          country?: string | null
          created_at?: string
          experience?: string | null
          found_via?: string | null
          gender?: string | null
          instagram?: string | null
          instagram_followers?: number | null
          languages?: string[]
          linkedin?: string | null
          listed?: boolean
          location?: string | null
          niches?: string[]
          on_camera?: string | null
          portfolio?: NonNullable<Json>
          styles?: string[]
          tiktok?: string | null
          tiktok_followers?: number | null
          updated_at?: string
          user_id?: string
          weekly_capacity?: string | null
          x?: string | null
          youtube?: string | null
          youtube_followers?: number | null
        }
        Relationships: []
      }
      creator_projects: {
        Row: {
          assignment_id: string | null
          company_id: string
          created_at: string
          creator_id: string
          document: NonNullable<Json>
          format: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          company_id: string
          created_at?: string
          creator_id: string
          document?: NonNullable<Json>
          format: string
          id?: string
          updated_at?: string
        }
        Update: {
          assignment_id?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string
          document?: NonNullable<Json>
          format?: string
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_projects_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_projects_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_projects_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_projects_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_reminders: {
        Row: {
          company_id: string
          created_at: string
          creator_id: string
          id: string
          kind: string
          sent_on: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          creator_id: string
          id?: string
          kind: string
          sent_on: string
        }
        Update: {
          company_id?: string
          created_at?: string
          creator_id?: string
          id?: string
          kind?: string
          sent_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_reminders_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_reminders_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_reminders_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_setup_progress: {
        Row: {
          company_id: string | null
          creator_id: string
          nudged_at: string | null
          nudges: number
          since: string
          step: string
          updated_at: string
          waiting: boolean
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          creator_id: string
          nudged_at?: string | null
          nudges?: number
          since?: string
          step: string
          updated_at?: string
          waiting?: boolean
        }
        Update: {
          company_id?: string | null
          creator_id?: string
          nudged_at?: string | null
          nudges?: number
          since?: string
          step?: string
          updated_at?: string
          waiting?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "creator_setup_progress_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_setup_progress_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_setup_progress_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_social_profiles: {
        Row: {
          company_id: string
          created_at: string
          creator_id: string
          upload_post_profile: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          creator_id: string
          upload_post_profile: string
        }
        Update: {
          company_id?: string
          created_at?: string
          creator_id?: string
          upload_post_profile?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_social_profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_social_profiles_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_social_profiles_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_streaks: {
        Row: {
          company_id: string
          creator_id: string
          current_streak: number
          grace_used_on: string | null
          id: string
          last_counted_date: string | null
          longest_streak: number
        }
        ComputedFields: never
        Insert: {
          company_id: string
          creator_id: string
          current_streak?: number
          grace_used_on?: string | null
          id?: string
          last_counted_date?: string | null
          longest_streak?: number
        }
        Update: {
          company_id?: string
          creator_id?: string
          current_streak?: number
          grace_used_on?: string | null
          id?: string
          last_counted_date?: string | null
          longest_streak?: number
        }
        Relationships: [
          {
            foreignKeyName: "creator_streaks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_streaks_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_streaks_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_wallets: {
        Row: {
          available_cents: number
          company_id: string
          creator_id: string
          id: string
          mercury_invite_id: string | null
          mercury_invite_reminder_sent_at: string | null
          mercury_invite_sent_at: string | null
          mercury_invite_status: string
          mercury_onboarded_at: string | null
          mercury_onboarding_url: string | null
          mercury_recipient_id: string | null
          mercury_w9_status: string
          payout_rail: string
          payout_ready: boolean
          pending_cents: number
          stripe_connect_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          available_cents?: number
          company_id: string
          creator_id: string
          id?: string
          mercury_invite_id?: string | null
          mercury_invite_reminder_sent_at?: string | null
          mercury_invite_sent_at?: string | null
          mercury_invite_status?: string
          mercury_onboarded_at?: string | null
          mercury_onboarding_url?: string | null
          mercury_recipient_id?: string | null
          mercury_w9_status?: string
          payout_rail?: string
          payout_ready?: boolean
          pending_cents?: number
          stripe_connect_account_id?: string | null
        }
        Update: {
          available_cents?: number
          company_id?: string
          creator_id?: string
          id?: string
          mercury_invite_id?: string | null
          mercury_invite_reminder_sent_at?: string | null
          mercury_invite_sent_at?: string | null
          mercury_invite_status?: string
          mercury_onboarded_at?: string | null
          mercury_onboarding_url?: string | null
          mercury_recipient_id?: string | null
          mercury_w9_status?: string
          payout_rail?: string
          payout_ready?: boolean
          pending_cents?: number
          stripe_connect_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creator_wallets_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_wallets_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_wallets_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_warmups: {
        Row: {
          company_id: string
          creator_id: string
          done_sent: boolean
          ends_at: string
          ping_times: string[]
          pings_sent: number
          started_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          creator_id: string
          done_sent?: boolean
          ends_at: string
          ping_times?: string[]
          pings_sent?: number
          started_at?: string
        }
        Update: {
          company_id?: string
          creator_id?: string
          done_sent?: boolean
          ends_at?: string
          ping_times?: string[]
          pings_sent?: number
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "creator_warmups_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_warmups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_warmups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      feature_screenshots: {
        Row: {
          company_id: string
          created_at: string
          feature_id: string
          id: string
          path: string
          shape: string
          sort_order: number
          source: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          feature_id: string
          id?: string
          path: string
          shape?: string
          sort_order?: number
          source?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          feature_id?: string
          id?: string
          path?: string
          shape?: string
          sort_order?: number
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "feature_screenshots_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feature_screenshots_feature_id_fkey"
            columns: ["feature_id"]
            isOneToOne: false
            referencedRelation: "brain_features"
            referencedColumns: ["id"]
          },
        ]
      }
      format_examples: {
        Row: {
          company_id: string
          created_at: string | null
          example: string
          format_id: string
          id: string
          slot_key: string
          source: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string | null
          example: string
          format_id: string
          id?: string
          slot_key: string
          source: string
        }
        Update: {
          company_id?: string
          created_at?: string | null
          example?: string
          format_id?: string
          id?: string
          slot_key?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "format_examples_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "format_examples_format_id_fkey"
            columns: ["format_id"]
            isOneToOne: false
            referencedRelation: "formats"
            referencedColumns: ["id"]
          },
        ]
      }
      formats: {
        Row: {
          beat_timing: string | null
          bible_version: string
          cta_keyword_policy: string
          family: string
          id: string
          kill_rules: string[]
          name: string
          primary_signal: string
          requires: string[]
          slide_count_max: number | null
          slide_count_min: number | null
          slot_schema: NonNullable<Json>
          target_length_max_sec: number | null
          target_length_min_sec: number | null
          when_to_use: string
          why_it_works: string
        }
        ComputedFields: never
        Insert: {
          beat_timing?: string | null
          bible_version: string
          cta_keyword_policy: string
          family: string
          id: string
          kill_rules?: string[]
          name: string
          primary_signal: string
          requires?: string[]
          slide_count_max?: number | null
          slide_count_min?: number | null
          slot_schema: NonNullable<Json>
          target_length_max_sec?: number | null
          target_length_min_sec?: number | null
          when_to_use: string
          why_it_works: string
        }
        Update: {
          beat_timing?: string | null
          bible_version?: string
          cta_keyword_policy?: string
          family?: string
          id?: string
          kill_rules?: string[]
          name?: string
          primary_signal?: string
          requires?: string[]
          slide_count_max?: number | null
          slide_count_min?: number | null
          slot_schema?: NonNullable<Json>
          target_length_max_sec?: number | null
          target_length_min_sec?: number | null
          when_to_use?: string
          why_it_works?: string
        }
        Relationships: []
      }
      leads: {
        Row: {
          company: string | null
          created_at: string
          email: string
          handled_at: string | null
          id: string
          kind: string
          message: string | null
          name: string
          phone: string | null
          source: string | null
          user_agent: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          company?: string | null
          created_at?: string
          email: string
          handled_at?: string | null
          id?: string
          kind: string
          message?: string | null
          name: string
          phone?: string | null
          source?: string | null
          user_agent?: string | null
          website?: string | null
        }
        Update: {
          company?: string | null
          created_at?: string
          email?: string
          handled_at?: string | null
          id?: string
          kind?: string
          message?: string | null
          name?: string
          phone?: string | null
          source?: string | null
          user_agent?: string | null
          website?: string | null
        }
        Relationships: []
      }
      leave_requests: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          company_id: string
          created_at: string
          creator_id: string
          ends_on: string
          id: string
          reason: string
          status: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          company_id: string
          created_at?: string
          creator_id: string
          ends_on: string
          id?: string
          reason?: string
          status?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string
          ends_on?: string
          id?: string
          reason?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      library_briefs: {
        Row: {
          audio: Json | null
          caption: string | null
          clip_variants: Json | null
          clips: Json | null
          company_id: string
          created_at: string
          created_by: string | null
          from_id: string | null
          g: Json | null
          id: string
          kind: string
          link: string | null
          lt: Json | null
          notes: string
          tags: string[]
          title: string
          type: string
          updated_at: string
          variants: Json | null
        }
        ComputedFields: never
        Insert: {
          audio?: Json | null
          caption?: string | null
          clip_variants?: Json | null
          clips?: Json | null
          company_id: string
          created_at?: string
          created_by?: string | null
          from_id?: string | null
          g?: Json | null
          id: string
          kind: string
          link?: string | null
          lt?: Json | null
          notes?: string
          tags?: string[]
          title: string
          type: string
          updated_at?: string
          variants?: Json | null
        }
        Update: {
          audio?: Json | null
          caption?: string | null
          clip_variants?: Json | null
          clips?: Json | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          from_id?: string | null
          g?: Json | null
          id?: string
          kind?: string
          link?: string | null
          lt?: Json | null
          notes?: string
          tags?: string[]
          title?: string
          type?: string
          updated_at?: string
          variants?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "library_briefs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_briefs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_briefs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      library_items: {
        Row: {
          carousel_brief_id: string | null
          company_id: string
          created_at: string
          created_by: string | null
          creator_id: string | null
          id: string
          last_brief_id: string | null
          last_used_at: string | null
          notes: string | null
          post_id: string | null
          post_type_id: string | null
          source: string
          text: string | null
          thumbnail_url: string | null
          url: string | null
          used_count: number
          video_brief_id: string | null
        }
        ComputedFields: never
        Insert: {
          carousel_brief_id?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          creator_id?: string | null
          id?: string
          last_brief_id?: string | null
          last_used_at?: string | null
          notes?: string | null
          post_id?: string | null
          post_type_id?: string | null
          source: string
          text?: string | null
          thumbnail_url?: string | null
          url?: string | null
          used_count?: number
          video_brief_id?: string | null
        }
        Update: {
          carousel_brief_id?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          creator_id?: string | null
          id?: string
          last_brief_id?: string | null
          last_used_at?: string | null
          notes?: string | null
          post_id?: string | null
          post_type_id?: string | null
          source?: string
          text?: string | null
          thumbnail_url?: string | null
          url?: string | null
          used_count?: number
          video_brief_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "library_items_carousel_brief_id_fkey"
            columns: ["carousel_brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_last_brief_id_fkey"
            columns: ["last_brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_post_type_id_fkey"
            columns: ["post_type_id"]
            isOneToOne: false
            referencedRelation: "post_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "library_items_video_brief_id_fkey"
            columns: ["video_brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_reference_notes: {
        Row: {
          listing_id: string
          note: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          listing_id: string
          note: string
          updated_at?: string
          url: string
        }
        Update: {
          listing_id?: string
          note?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_reference_notes_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_chat_members: {
        Row: {
          added_at: string
          chat_id: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          chat_id: string
          profile_id: string
        }
        Update: {
          added_at?: string
          chat_id?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "manager_chat_members_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "manager_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chat_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chat_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_chat_reads: {
        Row: {
          chat_id: string
          last_read_at: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          chat_id: string
          last_read_at?: string
          profile_id: string
        }
        Update: {
          chat_id?: string
          last_read_at?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "manager_chat_reads_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "manager_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chat_reads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chat_reads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_chats: {
        Row: {
          all_creators: boolean
          campaign_id: string | null
          company_id: string
          created_at: string
          created_by: string | null
          id: string
          is_announcements: boolean
          is_general: boolean
          kind: string
          name: string | null
          user_a: string | null
          user_b: string | null
        }
        ComputedFields: never
        Insert: {
          all_creators?: boolean
          campaign_id?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_announcements?: boolean
          is_general?: boolean
          kind: string
          name?: string | null
          user_a?: string | null
          user_b?: string | null
        }
        Update: {
          all_creators?: boolean
          campaign_id?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_announcements?: boolean
          is_general?: boolean
          kind?: string
          name?: string | null
          user_a?: string | null
          user_b?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "manager_chats_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_user_a_fkey"
            columns: ["user_a"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_user_a_fkey"
            columns: ["user_a"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_user_b_fkey"
            columns: ["user_b"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_chats_user_b_fkey"
            columns: ["user_b"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_message_reactions: {
        Row: {
          created_at: string
          emoji: string
          message_id: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          emoji: string
          message_id: string
          profile_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          message_id?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "manager_message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "manager_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_message_reactions_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_message_reactions_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_messages: {
        Row: {
          assignment_id: string | null
          author_id: string
          body: string
          brief_id: string | null
          chat_id: string
          company_id: string
          created_at: string
          forward_label: string | null
          id: string
          media_kind: string | null
          media_path: string | null
          reply_to_id: string | null
          voice_duration_ms: number | null
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          author_id: string
          body?: string
          brief_id?: string | null
          chat_id: string
          company_id: string
          created_at?: string
          forward_label?: string | null
          id?: string
          media_kind?: string | null
          media_path?: string | null
          reply_to_id?: string | null
          voice_duration_ms?: number | null
        }
        Update: {
          assignment_id?: string | null
          author_id?: string
          body?: string
          brief_id?: string | null
          chat_id?: string
          company_id?: string
          created_at?: string
          forward_label?: string | null
          id?: string
          media_kind?: string | null
          media_path?: string | null
          reply_to_id?: string | null
          voice_duration_ms?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "manager_messages_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "manager_chats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "manager_messages_reply_to_id_fkey"
            columns: ["reply_to_id"]
            isOneToOne: false
            referencedRelation: "manager_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_applications: {
        Row: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          apply_signature_svg?: string | null
          apply_signed_at?: string | null
          apply_signed_ip?: string | null
          apply_signed_name?: string | null
          apply_signed_user_agent?: string | null
          company_id: string
          contract_body?: string | null
          contract_sha256?: string | null
          contract_title?: string | null
          contract_version?: number | null
          created_at?: string
          creator_id: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          invite_message?: string | null
          invited_by?: string | null
          listing_id: string
          note?: string | null
          origin: string
          pay_terms?: Json | null
          signature_svg?: string | null
          signed_at?: string | null
          signed_ip?: string | null
          signed_name?: string | null
          signed_user_agent?: string | null
          start_date?: string | null
          status: string
          terms_from?: string | null
          updated_at?: string
        }
        Update: {
          apply_signature_svg?: string | null
          apply_signed_at?: string | null
          apply_signed_ip?: string | null
          apply_signed_name?: string | null
          apply_signed_user_agent?: string | null
          company_id?: string
          contract_body?: string | null
          contract_sha256?: string | null
          contract_title?: string | null
          contract_version?: number | null
          created_at?: string
          creator_id?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          invite_message?: string | null
          invited_by?: string | null
          listing_id?: string
          note?: string | null
          origin?: string
          pay_terms?: Json | null
          signature_svg?: string | null
          signed_at?: string | null
          signed_ip?: string | null
          signed_name?: string | null
          signed_user_agent?: string | null
          start_date?: string | null
          status?: string
          terms_from?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_applications_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_applications_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_listings: {
        Row: {
          about: string | null
          brand_color: string | null
          cents_per_1k_views: number
          company_id: string
          contract_body: string
          contract_title: string
          contract_version: number
          created_at: string
          created_by: string | null
          extra_terms: string | null
          id: string
          instagram: string | null
          min_age: number
          min_views: number
          niches: string[]
          opened_at: string | null
          platforms: string[]
          post_days: number[]
          post_formats: string[]
          posts_per_day_max: number
          posts_per_day_min: number
          posts_per_week: number
          requirements: string | null
          spots: number | null
          start_days: number
          static_post_cents: number
          status: string
          tagline: string | null
          terms_by_noni: boolean
          tiktok: string | null
          title: string
          type_rates: NonNullable<Json>
          updated_at: string
          video_post_cents: number
          view_pay_cap_cents: number
          website: string | null
          listing_pay_terms: Json | null
          listing_terms: Json | null
        }
        ComputedFields: "listing_pay_terms" | "listing_terms"
        Insert: {
          about?: string | null
          brand_color?: string | null
          cents_per_1k_views?: number
          company_id: string
          contract_body?: string
          contract_title?: string
          contract_version?: number
          created_at?: string
          created_by?: string | null
          extra_terms?: string | null
          id?: string
          instagram?: string | null
          min_age?: number
          min_views?: number
          niches?: string[]
          opened_at?: string | null
          platforms?: string[]
          post_days?: number[]
          post_formats?: string[]
          posts_per_day_max?: number
          posts_per_day_min?: number
          posts_per_week?: number
          requirements?: string | null
          spots?: number | null
          start_days?: number
          static_post_cents?: number
          status?: string
          tagline?: string | null
          terms_by_noni?: boolean
          tiktok?: string | null
          title: string
          type_rates?: NonNullable<Json>
          updated_at?: string
          video_post_cents?: number
          view_pay_cap_cents?: number
          website?: string | null
        }
        Update: {
          about?: string | null
          brand_color?: string | null
          cents_per_1k_views?: number
          company_id?: string
          contract_body?: string
          contract_title?: string
          contract_version?: number
          created_at?: string
          created_by?: string | null
          extra_terms?: string | null
          id?: string
          instagram?: string | null
          min_age?: number
          min_views?: number
          niches?: string[]
          opened_at?: string | null
          platforms?: string[]
          post_days?: number[]
          post_formats?: string[]
          posts_per_day_max?: number
          posts_per_day_min?: number
          posts_per_week?: number
          requirements?: string | null
          spots?: number | null
          start_days?: number
          static_post_cents?: number
          status?: string
          tagline?: string | null
          terms_by_noni?: boolean
          tiktok?: string | null
          title?: string
          type_rates?: NonNullable<Json>
          updated_at?: string
          video_post_cents?: number
          view_pay_cap_cents?: number
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listings_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_matches: {
        Row: {
          computed_at: string
          creator_id: string
          listing_id: string
          reason: string | null
          score: number
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          creator_id: string
          listing_id: string
          reason?: string | null
          score: number
        }
        Update: {
          computed_at?: string
          creator_id?: string
          listing_id?: string
          reason?: string | null
          score?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_matches_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_matches_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_matches_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_messages: {
        Row: {
          application_id: string
          body: string
          company_id: string
          created_at: string
          from_company: boolean
          id: string
          read_at: string | null
          sender_id: string | null
        }
        ComputedFields: never
        Insert: {
          application_id: string
          body: string
          company_id: string
          created_at?: string
          from_company: boolean
          id?: string
          read_at?: string | null
          sender_id?: string | null
        }
        Update: {
          application_id?: string
          body?: string
          company_id?: string
          created_at?: string
          from_company?: boolean
          id?: string
          read_at?: string | null
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_messages_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "marketplace_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      media_library: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          description: string | null
          duration_ms: number | null
          height: number | null
          id: string
          kind: string
          path: string
          thumb_path: string | null
          title: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_ms?: number | null
          height?: number | null
          id?: string
          kind: string
          path: string
          thumb_path?: string | null
          title?: string | null
          width?: number | null
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          duration_ms?: number | null
          height?: number | null
          id?: string
          kind?: string
          path?: string
          thumb_path?: string | null
          title?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_library_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_library_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_library_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mercury_payouts: {
        Row: {
          amount_cents: number
          company_id: string
          created_at: string
          creator_id: string
          failure_reason: string | null
          id: string
          idempotency_key: string
          mercury_transaction_id: string | null
          period_end: string
          period_start: string
          sent_at: string | null
          settled_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          company_id: string
          created_at?: string
          creator_id: string
          failure_reason?: string | null
          id?: string
          idempotency_key: string
          mercury_transaction_id?: string | null
          period_end: string
          period_start: string
          sent_at?: string | null
          settled_at?: string | null
          status?: string
        }
        Update: {
          amount_cents?: number
          company_id?: string
          created_at?: string
          creator_id?: string
          failure_reason?: string | null
          id?: string
          idempotency_key?: string
          mercury_transaction_id?: string | null
          period_end?: string
          period_start?: string
          sent_at?: string | null
          settled_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "mercury_payouts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mercury_payouts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mercury_payouts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mercury_webhook_events: {
        Row: {
          id: string
          operation_type: string | null
          processed_at: string | null
          received_at: string
          resource_id: string | null
          resource_type: string | null
        }
        ComputedFields: never
        Insert: {
          id: string
          operation_type?: string | null
          processed_at?: string | null
          received_at?: string
          resource_id?: string | null
          resource_type?: string | null
        }
        Update: {
          id?: string
          operation_type?: string | null
          processed_at?: string | null
          received_at?: string
          resource_id?: string | null
          resource_type?: string | null
        }
        Relationships: []
      }
      message_reactions: {
        Row: {
          created_at: string
          emoji: string
          message_id: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          emoji: string
          message_id: string
          profile_id?: string
        }
        Update: {
          created_at?: string
          emoji?: string
          message_id?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reactions_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_reads: {
        Row: {
          company_id: string
          creator_id: string
          last_read_at: string
          profile_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          creator_id: string
          last_read_at?: string
          profile_id: string
        }
        Update: {
          company_id?: string
          creator_id?: string
          last_read_at?: string
          profile_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reads_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reads_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reads_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_reads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          assignment_id: string | null
          author_id: string
          body: string
          brief_id: string | null
          company_id: string
          created_at: string
          creator_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          author_id: string
          body: string
          brief_id?: string | null
          company_id: string
          created_at?: string
          creator_id: string
          id?: string
        }
        Update: {
          assignment_id?: string | null
          author_id?: string
          body?: string
          brief_id?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_brief_id_fkey"
            columns: ["brief_id"]
            isOneToOne: false
            referencedRelation: "briefs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      noni_message_reads: {
        Row: {
          creator_id: string
          creator_read_at: string | null
          noni_read_at: string | null
        }
        ComputedFields: never
        Insert: {
          creator_id: string
          creator_read_at?: string | null
          noni_read_at?: string | null
        }
        Update: {
          creator_id?: string
          creator_read_at?: string | null
          noni_read_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "noni_message_reads_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: true
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "noni_message_reads_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      noni_messages: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          creator_id: string
          from_noni: boolean
          id: string
          welcome: boolean
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          creator_id: string
          from_noni: boolean
          id?: string
          welcome?: boolean
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          creator_id?: string
          from_noni?: boolean
          id?: string
          welcome?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "noni_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "noni_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "noni_messages_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "noni_messages_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          company_id: string
          created_at: string
          data: NonNullable<Json>
          deep_link: string
          event: string
          id: string
          profile_id: string
          read_at: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          body: string
          company_id: string
          created_at?: string
          data?: NonNullable<Json>
          deep_link: string
          event: string
          id?: string
          profile_id: string
          read_at?: string | null
          title: string
        }
        Update: {
          body?: string
          company_id?: string
          created_at?: string
          data?: NonNullable<Json>
          deep_link?: string
          event?: string
          id?: string
          profile_id?: string
          read_at?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ocr_cache: {
        Row: {
          company_id: string
          created_at: string | null
          image_hash: string
          slide_text: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string | null
          image_hash: string
          slide_text: string
        }
        Update: {
          company_id?: string
          created_at?: string | null
          image_hash?: string
          slide_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "ocr_cache_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      payouts: {
        Row: {
          amount_cents: number
          company_id: string
          completed_at: string | null
          created_at: string | null
          creator_id: string
          id: string
          status: string
          stripe_transfer_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          company_id: string
          completed_at?: string | null
          created_at?: string | null
          creator_id: string
          id?: string
          status?: string
          stripe_transfer_id?: string | null
        }
        Update: {
          amount_cents?: number
          company_id?: string
          completed_at?: string | null
          created_at?: string | null
          creator_id?: string
          id?: string
          status?: string
          stripe_transfer_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payouts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_flags: {
        Row: {
          enabled: boolean
          key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          key: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          key?: string
          updated_at?: string
        }
        Relationships: []
      }
      platform_stripe_companies: {
        Row: {
          company_id: string
          created_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_stripe_companies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      post_captions: {
        Row: {
          assignment_id: string | null
          brief_key: string
          caption: string
          company_id: string
          created_at: string
          creator_id: string | null
          id: string
          norm: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          brief_key: string
          caption: string
          company_id: string
          created_at?: string
          creator_id?: string | null
          id?: string
          norm: string
        }
        Update: {
          assignment_id?: string | null
          brief_key?: string
          caption?: string
          company_id?: string
          created_at?: string
          creator_id?: string | null
          id?: string
          norm?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_captions_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_captions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_captions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_captions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_metrics: {
        Row: {
          comments: number | null
          completion_rate: number | null
          fetched_at: string | null
          id: string
          keyword_comment_count: number | null
          likes: number | null
          link_clicks: number | null
          post_id: string
          profile_clicks: number | null
          saves: number | null
          shares: number | null
          views: number | null
        }
        ComputedFields: never
        Insert: {
          comments?: number | null
          completion_rate?: number | null
          fetched_at?: string | null
          id?: string
          keyword_comment_count?: number | null
          likes?: number | null
          link_clicks?: number | null
          post_id: string
          profile_clicks?: number | null
          saves?: number | null
          shares?: number | null
          views?: number | null
        }
        Update: {
          comments?: number | null
          completion_rate?: number | null
          fetched_at?: string | null
          id?: string
          keyword_comment_count?: number | null
          likes?: number | null
          link_clicks?: number | null
          post_id?: string
          profile_clicks?: number | null
          saves?: number | null
          shares?: number | null
          views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "post_metrics_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      post_types: {
        Row: {
          clip_structure: string
          company_id: string
          created_at: string
          default_week_count: number
          family: string
          id: string
          key: string
          label: string
          max_points: number
          min_points: number
          requires_credential: boolean
          requires_plug: boolean
          sort_order: number
          target_words_max: number | null
          target_words_min: number | null
        }
        ComputedFields: never
        Insert: {
          clip_structure: string
          company_id: string
          created_at?: string
          default_week_count?: number
          family: string
          id?: string
          key: string
          label: string
          max_points: number
          min_points: number
          requires_credential?: boolean
          requires_plug?: boolean
          sort_order?: number
          target_words_max?: number | null
          target_words_min?: number | null
        }
        Update: {
          clip_structure?: string
          company_id?: string
          created_at?: string
          default_week_count?: number
          family?: string
          id?: string
          key?: string
          label?: string
          max_points?: number
          min_points?: number
          requires_credential?: boolean
          requires_plug?: boolean
          sort_order?: number
          target_words_max?: number | null
          target_words_min?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "post_types_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      post_variants: {
        Row: {
          clips: Json | null
          company_id: string
          created_at: string
          creator_id: string
          library_brief_id: string
          long_text: string | null
          sig: string | null
          slot: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          clips?: Json | null
          company_id: string
          created_at?: string
          creator_id: string
          library_brief_id: string
          long_text?: string | null
          sig?: string | null
          slot: number
          updated_at?: string
        }
        Update: {
          clips?: Json | null
          company_id?: string
          created_at?: string
          creator_id?: string
          library_brief_id?: string
          long_text?: string | null
          sig?: string | null
          slot?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_variants_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_variants_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_variants_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_variants_library_brief_id_fkey"
            columns: ["library_brief_id"]
            isOneToOne: false
            referencedRelation: "library_briefs"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          assignment_id: string | null
          id: string
          metrics_checked_at: string | null
          metrics_failed_at: string | null
          milestones_fired: number[]
          platform: string | null
          post_url: string | null
          posted_at: string | null
          provider_post_id: string | null
          status: string | null
          submission_id: string
          task_id: string | null
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          id?: string
          metrics_checked_at?: string | null
          metrics_failed_at?: string | null
          milestones_fired?: number[]
          platform?: string | null
          post_url?: string | null
          posted_at?: string | null
          provider_post_id?: string | null
          status?: string | null
          submission_id: string
          task_id?: string | null
        }
        Update: {
          assignment_id?: string | null
          id?: string
          metrics_checked_at?: string | null
          metrics_failed_at?: string | null
          milestones_fired?: number[]
          platform?: string | null
          post_url?: string | null
          posted_at?: string | null
          provider_post_id?: string | null
          status?: string | null
          submission_id?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "posts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "content_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      product_features: {
        Row: {
          approved: boolean
          claim: string
          clip_url: string | null
          company_id: string
          created_at: string
          id: string
          is_general: boolean
          name: string
          rejected: boolean
          screenshot_url: string | null
          source: string
          source_ref: string | null
          surface: string | null
          what_it_does: string
        }
        ComputedFields: never
        Insert: {
          approved?: boolean
          claim: string
          clip_url?: string | null
          company_id: string
          created_at?: string
          id?: string
          is_general?: boolean
          name: string
          rejected?: boolean
          screenshot_url?: string | null
          source: string
          source_ref?: string | null
          surface?: string | null
          what_it_does: string
        }
        Update: {
          approved?: boolean
          claim?: string
          clip_url?: string | null
          company_id?: string
          created_at?: string
          id?: string
          is_general?: boolean
          name?: string
          rejected?: boolean
          screenshot_url?: string | null
          source?: string
          source_ref?: string | null
          surface?: string | null
          what_it_does?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_features_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          active_company_id: string | null
          available: boolean
          avatar_path: string | null
          baseline_primary_signal: number | null
          baseline_updated_at: string | null
          bio_facts: NonNullable<Json>
          birthday: string | null
          can_create: boolean
          can_film_with_second_person: boolean
          created_at: string | null
          credential_line: string | null
          expo_push_token: string | null
          full_name: string | null
          has_credential: boolean
          has_scar_tissue: boolean
          has_transformation: boolean
          id: string
          lives_the_identity: boolean
          notification_prefs: NonNullable<Json>
          on_camera_comfortable: boolean
          onboarded: boolean | null
          onboarding_answers: NonNullable<Json>
          phone: string | null
          role: string
          script_mode: string
          timezone: string | null
          upload_post_profile: string | null
        }
        ComputedFields: never
        Insert: {
          active_company_id?: string | null
          available?: boolean
          avatar_path?: string | null
          baseline_primary_signal?: number | null
          baseline_updated_at?: string | null
          bio_facts?: NonNullable<Json>
          birthday?: string | null
          can_create?: boolean
          can_film_with_second_person?: boolean
          created_at?: string | null
          credential_line?: string | null
          expo_push_token?: string | null
          full_name?: string | null
          has_credential?: boolean
          has_scar_tissue?: boolean
          has_transformation?: boolean
          id: string
          lives_the_identity?: boolean
          notification_prefs?: NonNullable<Json>
          on_camera_comfortable?: boolean
          onboarded?: boolean | null
          onboarding_answers?: NonNullable<Json>
          phone?: string | null
          role: string
          script_mode?: string
          timezone?: string | null
          upload_post_profile?: string | null
        }
        Update: {
          active_company_id?: string | null
          available?: boolean
          avatar_path?: string | null
          baseline_primary_signal?: number | null
          baseline_updated_at?: string | null
          bio_facts?: NonNullable<Json>
          birthday?: string | null
          can_create?: boolean
          can_film_with_second_person?: boolean
          created_at?: string | null
          credential_line?: string | null
          expo_push_token?: string | null
          full_name?: string | null
          has_credential?: boolean
          has_scar_tissue?: boolean
          has_transformation?: boolean
          id?: string
          lives_the_identity?: boolean
          notification_prefs?: NonNullable<Json>
          on_camera_comfortable?: boolean
          onboarded?: boolean | null
          onboarding_answers?: NonNullable<Json>
          phone?: string | null
          role?: string
          script_mode?: string
          timezone?: string | null
          upload_post_profile?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_company_id_fkey"
            columns: ["active_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      push_tickets: {
        Row: {
          checked_at: string | null
          created_at: string
          error: string | null
          id: string
          message: string | null
          ticket_id: string | null
          token: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          message?: string | null
          ticket_id?: string | null
          token: string
        }
        Update: {
          checked_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          message?: string | null
          ticket_id?: string | null
          token?: string
        }
        Relationships: []
      }
      push_tokens: {
        Row: {
          created_at: string
          profile_id: string
          seen_at: string
          token: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          profile_id: string
          seen_at?: string
          token: string
        }
        Update: {
          created_at?: string
          profile_id?: string
          seen_at?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_tokens_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_tokens_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      recording_drafts: {
        Row: {
          assignment_id: string
          company_id: string
          creator_id: string
          edits: NonNullable<Json>
          id: string
          segments: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          company_id: string
          creator_id: string
          edits?: NonNullable<Json>
          id?: string
          segments?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          assignment_id?: string
          company_id?: string
          creator_id?: string
          edits?: NonNullable<Json>
          id?: string
          segments?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recording_drafts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recording_drafts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recording_drafts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recording_drafts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reference_posts: {
        Row: {
          auto: boolean
          company_id: string
          created_at: string
          created_by: string
          error: string | null
          id: string
          note: string
          result: Json | null
          status: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          auto?: boolean
          company_id: string
          created_at?: string
          created_by: string
          error?: string | null
          id?: string
          note?: string
          result?: Json | null
          status?: string
          updated_at?: string
          url: string
        }
        Update: {
          auto?: boolean
          company_id?: string
          created_at?: string
          created_by?: string
          error?: string | null
          id?: string
          note?: string
          result?: Json | null
          status?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "reference_posts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reference_posts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reference_posts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reference_studies: {
        Row: {
          analysis: Json | null
          analysis_error: string | null
          analysis_phase: string | null
          analysis_started_at: string | null
          analysis_status: string | null
          analysis_version: number | null
          analyzed_at: string | null
          author: string | null
          author_followers: number | null
          caption: string | null
          comments: number | null
          company_id: string
          cover_url: string | null
          created_at: string
          duration_ms: number | null
          error: string | null
          format: string | null
          frame_sheets: Json | null
          id: string
          library_item_id: string | null
          likes: number | null
          media: string | null
          pattern: Json | null
          phase: string | null
          platform: string | null
          posted_at: string | null
          saves: number | null
          shares: number | null
          slide_texts: Json | null
          sound_original: boolean | null
          sound_title: string | null
          status: string
          studied_at: string | null
          transcript: string | null
          url: string
          views: number | null
        }
        ComputedFields: never
        Insert: {
          analysis?: Json | null
          analysis_error?: string | null
          analysis_phase?: string | null
          analysis_started_at?: string | null
          analysis_status?: string | null
          analysis_version?: number | null
          analyzed_at?: string | null
          author?: string | null
          author_followers?: number | null
          caption?: string | null
          comments?: number | null
          company_id: string
          cover_url?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          format?: string | null
          frame_sheets?: Json | null
          id?: string
          library_item_id?: string | null
          likes?: number | null
          media?: string | null
          pattern?: Json | null
          phase?: string | null
          platform?: string | null
          posted_at?: string | null
          saves?: number | null
          shares?: number | null
          slide_texts?: Json | null
          sound_original?: boolean | null
          sound_title?: string | null
          status?: string
          studied_at?: string | null
          transcript?: string | null
          url: string
          views?: number | null
        }
        Update: {
          analysis?: Json | null
          analysis_error?: string | null
          analysis_phase?: string | null
          analysis_started_at?: string | null
          analysis_status?: string | null
          analysis_version?: number | null
          analyzed_at?: string | null
          author?: string | null
          author_followers?: number | null
          caption?: string | null
          comments?: number | null
          company_id?: string
          cover_url?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          format?: string | null
          frame_sheets?: Json | null
          id?: string
          library_item_id?: string | null
          likes?: number | null
          media?: string | null
          pattern?: Json | null
          phase?: string | null
          platform?: string | null
          posted_at?: string | null
          saves?: number | null
          shares?: number | null
          slide_texts?: Json | null
          sound_original?: boolean | null
          sound_title?: string | null
          status?: string
          studied_at?: string | null
          transcript?: string | null
          url?: string
          views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "reference_studies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reference_studies_library_item_id_fkey"
            columns: ["library_item_id"]
            isOneToOne: false
            referencedRelation: "library_items"
            referencedColumns: ["id"]
          },
        ]
      }
      revenue_events: {
        Row: {
          amount_cents: number | null
          attribution_link_id: string | null
          company_id: string
          id: string
          occurred_at: string | null
          stripe_event_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents?: number | null
          attribution_link_id?: string | null
          company_id: string
          id?: string
          occurred_at?: string | null
          stripe_event_id?: string | null
        }
        Update: {
          amount_cents?: number | null
          attribution_link_id?: string | null
          company_id?: string
          id?: string
          occurred_at?: string | null
          stripe_event_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "revenue_events_attribution_link_id_fkey"
            columns: ["attribution_link_id"]
            isOneToOne: false
            referencedRelation: "attribution_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revenue_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      review_events: {
        Row: {
          action: string | null
          author_id: string
          created_at: string | null
          id: string
          note: string | null
          notes: Json | null
          segment_id: string | null
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          action?: string | null
          author_id: string
          created_at?: string | null
          id?: string
          note?: string | null
          notes?: Json | null
          segment_id?: string | null
          submission_id: string
        }
        Update: {
          action?: string | null
          author_id?: string
          created_at?: string | null
          id?: string
          note?: string | null
          notes?: Json | null
          segment_id?: string | null
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_events_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_events_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_events_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "submission_segments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "review_events_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      scout_creators: {
        Row: {
          age: string | null
          avatar_url: string | null
          bio: string | null
          code: string
          company_id: string
          contacted_at: string | null
          created_at: string
          dm: string | null
          email: string | null
          email_body: string | null
          email_subject: string | null
          engagement_rate: number | null
          followers: number | null
          gender: string | null
          handle: string
          id: string
          joined_at: string | null
          kind: string | null
          last_post_at: string | null
          likely_minor: boolean
          median_views: number | null
          name: string | null
          on_camera: boolean | null
          platform: string
          posts_found: number
          posts_per_week: number | null
          profile_id: string | null
          replied_at: string | null
          run_id: string | null
          score: number | null
          source: string
          status: string
          tags: string[]
          updated_at: string
          videos: NonNullable<Json>
          why: string | null
        }
        ComputedFields: never
        Insert: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          code?: string
          company_id: string
          contacted_at?: string | null
          created_at?: string
          dm?: string | null
          email?: string | null
          email_body?: string | null
          email_subject?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle: string
          id?: string
          joined_at?: string | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform: string
          posts_found?: number
          posts_per_week?: number | null
          profile_id?: string | null
          replied_at?: string | null
          run_id?: string | null
          score?: number | null
          source?: string
          status?: string
          tags?: string[]
          updated_at?: string
          videos?: NonNullable<Json>
          why?: string | null
        }
        Update: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          code?: string
          company_id?: string
          contacted_at?: string | null
          created_at?: string
          dm?: string | null
          email?: string | null
          email_body?: string | null
          email_subject?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle?: string
          id?: string
          joined_at?: string | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform?: string
          posts_found?: number
          posts_per_week?: number | null
          profile_id?: string | null
          replied_at?: string | null
          run_id?: string | null
          score?: number | null
          source?: string
          status?: string
          tags?: string[]
          updated_at?: string
          videos?: NonNullable<Json>
          why?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scout_creators_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_creators_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_creators_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_creators_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "scout_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      scout_kept_creators: {
        Row: {
          age: string | null
          avatar_url: string | null
          bio: string | null
          code: string | null
          company_id: string | null
          contacted_at: string | null
          created_at: string | null
          dm: string | null
          email: string | null
          email_body: string | null
          email_subject: string | null
          engagement_rate: number | null
          followers: number | null
          gender: string | null
          handle: string | null
          id: string | null
          joined_at: string | null
          kept_at: string | null
          kind: string | null
          last_post_at: string | null
          likely_minor: boolean | null
          median_views: number | null
          name: string | null
          on_camera: boolean | null
          platform: string | null
          posts_found: number | null
          posts_per_week: number | null
          profile_id: string | null
          replied_at: string | null
          run_id: string | null
          score: number | null
          source: string | null
          status: string | null
          tags: string[] | null
          updated_at: string | null
          videos: Json | null
          why: string | null
        }
        ComputedFields: never
        Insert: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          code?: string | null
          company_id?: string | null
          contacted_at?: string | null
          created_at?: string | null
          dm?: string | null
          email?: string | null
          email_body?: string | null
          email_subject?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle?: string | null
          id?: string | null
          joined_at?: string | null
          kept_at?: string | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean | null
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform?: string | null
          posts_found?: number | null
          posts_per_week?: number | null
          profile_id?: string | null
          replied_at?: string | null
          run_id?: string | null
          score?: number | null
          source?: string | null
          status?: string | null
          tags?: string[] | null
          updated_at?: string | null
          videos?: Json | null
          why?: string | null
        }
        Update: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          code?: string | null
          company_id?: string | null
          contacted_at?: string | null
          created_at?: string | null
          dm?: string | null
          email?: string | null
          email_body?: string | null
          email_subject?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle?: string | null
          id?: string | null
          joined_at?: string | null
          kept_at?: string | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean | null
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform?: string | null
          posts_found?: number | null
          posts_per_week?: number | null
          profile_id?: string | null
          replied_at?: string | null
          run_id?: string | null
          score?: number | null
          source?: string | null
          status?: string | null
          tags?: string[] | null
          updated_at?: string | null
          videos?: Json | null
          why?: string | null
        }
        Relationships: []
      }
      scout_kept_runs: {
        Row: {
          auto: boolean | null
          brief: string | null
          company_id: string | null
          counts: Json | null
          created_at: string | null
          created_by: string | null
          error: string | null
          finished_at: string | null
          id: string | null
          jobs: Json | null
          kept_at: string | null
          kept_website: string | null
          lease_until: string | null
          plan: Json | null
          search_id: string | null
          status: string | null
          title: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          auto?: boolean | null
          brief?: string | null
          company_id?: string | null
          counts?: Json | null
          created_at?: string | null
          created_by?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string | null
          jobs?: Json | null
          kept_at?: string | null
          kept_website?: string | null
          lease_until?: string | null
          plan?: Json | null
          search_id?: string | null
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          auto?: boolean | null
          brief?: string | null
          company_id?: string | null
          counts?: Json | null
          created_at?: string | null
          created_by?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string | null
          jobs?: Json | null
          kept_at?: string | null
          kept_website?: string | null
          lease_until?: string | null
          plan?: Json | null
          search_id?: string | null
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      scout_pool: {
        Row: {
          age: string | null
          avatar_url: string | null
          bio: string | null
          classified_at: string | null
          created_at: string
          email: string | null
          engagement_rate: number | null
          followers: number | null
          gender: string | null
          handle: string
          id: string
          is_person: boolean | null
          kind: string | null
          last_post_at: string | null
          likely_minor: boolean
          median_views: number | null
          name: string | null
          on_camera: boolean | null
          platform: string
          posts_per_week: number | null
          read_at: string
          search: unknown
          search_text: string
          topics: string[]
          updated_at: string
          videos: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          classified_at?: string | null
          created_at?: string
          email?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle: string
          id?: string
          is_person?: boolean | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform: string
          posts_per_week?: number | null
          read_at?: string
          search?: never
          search_text?: string
          topics?: string[]
          updated_at?: string
          videos?: NonNullable<Json>
        }
        Update: {
          age?: string | null
          avatar_url?: string | null
          bio?: string | null
          classified_at?: string | null
          created_at?: string
          email?: string | null
          engagement_rate?: number | null
          followers?: number | null
          gender?: string | null
          handle?: string
          id?: string
          is_person?: boolean | null
          kind?: string | null
          last_post_at?: string | null
          likely_minor?: boolean
          median_views?: number | null
          name?: string | null
          on_camera?: boolean | null
          platform?: string
          posts_per_week?: number | null
          read_at?: string
          search?: never
          search_text?: string
          topics?: string[]
          updated_at?: string
          videos?: NonNullable<Json>
        }
        Relationships: []
      }
      scout_requests: {
        Row: {
          brief: string
          company_id: string
          created_at: string
          handled_at: string | null
          id: string
          requested_by: string | null
        }
        ComputedFields: never
        Insert: {
          brief: string
          company_id: string
          created_at?: string
          handled_at?: string | null
          id?: string
          requested_by?: string | null
        }
        Update: {
          brief?: string
          company_id?: string
          created_at?: string
          handled_at?: string | null
          id?: string
          requested_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scout_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      scout_runs: {
        Row: {
          auto: boolean
          brief: string
          company_id: string
          counts: NonNullable<Json>
          created_at: string
          created_by: string | null
          error: string | null
          finished_at: string | null
          id: string
          jobs: NonNullable<Json>
          lease_until: string | null
          plan: NonNullable<Json>
          search_id: string | null
          status: string
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto?: boolean
          brief?: string
          company_id: string
          counts?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          jobs?: NonNullable<Json>
          lease_until?: string | null
          plan?: NonNullable<Json>
          search_id?: string | null
          status?: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          auto?: boolean
          brief?: string
          company_id?: string
          counts?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          jobs?: NonNullable<Json>
          lease_until?: string | null
          plan?: NonNullable<Json>
          search_id?: string | null
          status?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scout_runs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scout_runs_search_id_fkey"
            columns: ["search_id"]
            isOneToOne: false
            referencedRelation: "scout_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      search_queries: {
        Row: {
          company_id: string
          created_at: string
          id: string
          last_used_at: string | null
          query: string
          season_end: number | null
          season_start: number | null
          source: string
          used_count: number
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          query: string
          season_end?: number | null
          season_start?: number | null
          source: string
          used_count?: number
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          query?: string
          season_end?: number | null
          season_start?: number | null
          source?: string
          used_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "search_queries_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      sign_in_link_requests: {
        Row: {
          created_at: string
          email: string
          id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: never
        }
        Update: {
          created_at?: string
          email?: string
          id?: never
        }
        Relationships: []
      }
      signed_agreements: {
        Row: {
          application_id: string
          campaign_title: string | null
          company_id: string
          company_name: string
          company_signed_at: string | null
          company_signed_by: string | null
          company_signed_name: string | null
          contract_body: string
          contract_sha256: string
          contract_title: string
          contract_version: number | null
          created_at: string
          creator_id: string
          creator_name: string | null
          ended_at: string | null
          ended_reason: string | null
          id: string
          listing_id: string | null
          pay_from: string | null
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string
          signed_ip: string | null
          signed_name: string
          signed_user_agent: string | null
          start_date: string | null
        }
        ComputedFields: never
        Insert: {
          application_id: string
          campaign_title?: string | null
          company_id: string
          company_name: string
          company_signed_at?: string | null
          company_signed_by?: string | null
          company_signed_name?: string | null
          contract_body: string
          contract_sha256: string
          contract_title: string
          contract_version?: number | null
          created_at?: string
          creator_id: string
          creator_name?: string | null
          ended_at?: string | null
          ended_reason?: string | null
          id?: string
          listing_id?: string | null
          pay_from?: string | null
          pay_terms?: Json | null
          signature_svg?: string | null
          signed_at: string
          signed_ip?: string | null
          signed_name: string
          signed_user_agent?: string | null
          start_date?: string | null
        }
        Update: {
          application_id?: string
          campaign_title?: string | null
          company_id?: string
          company_name?: string
          company_signed_at?: string | null
          company_signed_by?: string | null
          company_signed_name?: string | null
          contract_body?: string
          contract_sha256?: string
          contract_title?: string
          contract_version?: number | null
          created_at?: string
          creator_id?: string
          creator_name?: string | null
          ended_at?: string | null
          ended_reason?: string | null
          id?: string
          listing_id?: string | null
          pay_from?: string | null
          pay_terms?: Json | null
          signature_svg?: string | null
          signed_at?: string
          signed_ip?: string | null
          signed_name?: string
          signed_user_agent?: string | null
          start_date?: string | null
        }
        Relationships: []
      }
      signup_daily: {
        Row: {
          code: string
          company_id: string
          count: number
          day: string
        }
        ComputedFields: never
        Insert: {
          code?: string
          company_id: string
          count?: number
          day: string
        }
        Update: {
          code?: string
          company_id?: string
          count?: number
          day?: string
        }
        Relationships: [
          {
            foreignKeyName: "signup_daily_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      source_accounts: {
        Row: {
          company_id: string
          corpus: string
          created_at: string | null
          handle: string
          id: string
          keeper_count: number
          keeper_rate: number | null
          kind: string
          last_scraped_at: string | null
          muted: boolean
          platform: string
          scraped_count: number
          status: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          corpus?: string
          created_at?: string | null
          handle: string
          id?: string
          keeper_count?: number
          keeper_rate?: never
          kind?: string
          last_scraped_at?: string | null
          muted?: boolean
          platform: string
          scraped_count?: number
          status?: string
        }
        Update: {
          company_id?: string
          corpus?: string
          created_at?: string | null
          handle?: string
          id?: string
          keeper_count?: number
          keeper_rate?: never
          kind?: string
          last_scraped_at?: string | null
          muted?: boolean
          platform?: string
          scraped_count?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_accounts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      source_posts: {
        Row: {
          caption: string
          comments: number
          company_id: string
          external_id: string
          fetched_at: string
          format: string
          handle: string
          hook: string
          id: string
          likes: number
          platform: string
          score: number
          shares: number
          thumbnail_url: string
          url: string
          views: number
          why: string
        }
        ComputedFields: never
        Insert: {
          caption?: string
          comments?: number
          company_id: string
          external_id: string
          fetched_at?: string
          format?: string
          handle: string
          hook?: string
          id?: string
          likes?: number
          platform: string
          score?: number
          shares?: number
          thumbnail_url?: string
          url: string
          views?: number
          why?: string
        }
        Update: {
          caption?: string
          comments?: number
          company_id?: string
          external_id?: string
          fetched_at?: string
          format?: string
          handle?: string
          hook?: string
          id?: string
          likes?: number
          platform?: string
          score?: number
          shares?: number
          thumbnail_url?: string
          url?: string
          views?: number
          why?: string
        }
        Relationships: [
          {
            foreignKeyName: "source_posts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      submission_segments: {
        Row: {
          attempt: number
          brief_segment_id: string | null
          company_id: string
          created_at: string
          duration_ms: number | null
          id: string
          slot_index: number
          status: string
          storage_path: string
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          brief_segment_id?: string | null
          company_id: string
          created_at?: string
          duration_ms?: number | null
          id?: string
          slot_index: number
          status?: string
          storage_path: string
          submission_id: string
        }
        Update: {
          attempt?: number
          brief_segment_id?: string | null
          company_id?: string
          created_at?: string
          duration_ms?: number | null
          id?: string
          slot_index?: number
          status?: string
          storage_path?: string
          submission_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "submission_segments_brief_segment_id_fkey"
            columns: ["brief_segment_id"]
            isOneToOne: false
            referencedRelation: "brief_segments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_segments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submission_segments_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      submissions: {
        Row: {
          assignment_id: string | null
          audio: Json | null
          audio_gain: number
          created_at: string | null
          creator_id: string
          cues: Json | null
          duration_seconds: number | null
          edit_document: Json | null
          id: string
          instagram_segment_paths: string[] | null
          overlay_render_id: string | null
          project_id: string | null
          render_claimed_at: string | null
          render_error: string | null
          render_status: string
          render_timeline: Json | null
          review_notified_at: string | null
          segment_paths: string[] | null
          slide_aspect: string
          task_id: string | null
          transcript: Json | null
          version: number | null
          video_path: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          audio?: Json | null
          audio_gain?: number
          created_at?: string | null
          creator_id: string
          cues?: Json | null
          duration_seconds?: number | null
          edit_document?: Json | null
          id?: string
          instagram_segment_paths?: string[] | null
          overlay_render_id?: string | null
          project_id?: string | null
          render_claimed_at?: string | null
          render_error?: string | null
          render_status?: string
          render_timeline?: Json | null
          review_notified_at?: string | null
          segment_paths?: string[] | null
          slide_aspect?: string
          task_id?: string | null
          transcript?: Json | null
          version?: number | null
          video_path: string
        }
        Update: {
          assignment_id?: string | null
          audio?: Json | null
          audio_gain?: number
          created_at?: string | null
          creator_id?: string
          cues?: Json | null
          duration_seconds?: number | null
          edit_document?: Json | null
          id?: string
          instagram_segment_paths?: string[] | null
          overlay_render_id?: string | null
          project_id?: string | null
          render_claimed_at?: string | null
          render_error?: string | null
          render_status?: string
          render_timeline?: Json | null
          review_notified_at?: string | null
          segment_paths?: string[] | null
          slide_aspect?: string
          task_id?: string | null
          transcript?: Json | null
          version?: number | null
          video_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "submissions_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submissions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submissions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submissions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "creator_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "submissions_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "content_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      terms_acceptances: {
        Row: {
          accepted_at: string
          audience: string
          company_id: string | null
          id: string
          ip: string | null
          user_agent: string | null
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          audience: string
          company_id?: string | null
          id?: string
          ip?: string | null
          user_agent?: string | null
          user_id: string
          version: string
        }
        Update: {
          accepted_at?: string
          audience?: string
          company_id?: string | null
          id?: string
          ip?: string | null
          user_agent?: string | null
          user_id?: string
          version?: string
        }
        Relationships: []
      }
      terms_requests: {
        Row: {
          body: string
          change_id: string | null
          company_id: string
          created_at: string
          handled_at: string | null
          handled_by: string | null
          id: string
          listing_id: string | null
          reply: string | null
          requested_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          body: string
          change_id?: string | null
          company_id: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          listing_id?: string | null
          reply?: string | null
          requested_by?: string | null
          status?: string
        }
        Update: {
          body?: string
          change_id?: string | null
          company_id?: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          listing_id?: string | null
          reply?: string | null
          requested_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "terms_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      trend_items: {
        Row: {
          author_handle: string | null
          caption: string | null
          classify_confidence: number | null
          classify_reason: string | null
          comments: number | null
          company_id: string
          content_fingerprint: string | null
          cover_url: string | null
          cta_keyword_count: number | null
          format: string
          format_id: string | null
          hook: string | null
          id: string
          image_urls: Json | null
          is_golden: boolean
          label: string | null
          label_reason: string | null
          labeled_by: string | null
          likes: number | null
          low_signal: boolean
          platform: string | null
          relevance_reason: string | null
          relevance_score: number | null
          remake_mode: string | null
          remake_mode_overridden: boolean
          remake_reason: string | null
          scraped_at: string | null
          shares: number | null
          slide_texts: Json | null
          slot_fills: Json | null
          source_kind: string | null
          source_url: string | null
          topic: string | null
          transcript: string | null
          views: number | null
          why_it_works: string | null
        }
        ComputedFields: never
        Insert: {
          author_handle?: string | null
          caption?: string | null
          classify_confidence?: number | null
          classify_reason?: string | null
          comments?: number | null
          company_id: string
          content_fingerprint?: string | null
          cover_url?: string | null
          cta_keyword_count?: number | null
          format?: string
          format_id?: string | null
          hook?: string | null
          id?: string
          image_urls?: Json | null
          is_golden?: boolean
          label?: string | null
          label_reason?: string | null
          labeled_by?: string | null
          likes?: number | null
          low_signal?: boolean
          platform?: string | null
          relevance_reason?: string | null
          relevance_score?: number | null
          remake_mode?: string | null
          remake_mode_overridden?: boolean
          remake_reason?: string | null
          scraped_at?: string | null
          shares?: number | null
          slide_texts?: Json | null
          slot_fills?: Json | null
          source_kind?: string | null
          source_url?: string | null
          topic?: string | null
          transcript?: string | null
          views?: number | null
          why_it_works?: string | null
        }
        Update: {
          author_handle?: string | null
          caption?: string | null
          classify_confidence?: number | null
          classify_reason?: string | null
          comments?: number | null
          company_id?: string
          content_fingerprint?: string | null
          cover_url?: string | null
          cta_keyword_count?: number | null
          format?: string
          format_id?: string | null
          hook?: string | null
          id?: string
          image_urls?: Json | null
          is_golden?: boolean
          label?: string | null
          label_reason?: string | null
          labeled_by?: string | null
          likes?: number | null
          low_signal?: boolean
          platform?: string | null
          relevance_reason?: string | null
          relevance_score?: number | null
          remake_mode?: string | null
          remake_mode_overridden?: boolean
          remake_reason?: string | null
          scraped_at?: string | null
          shares?: number | null
          slide_texts?: Json | null
          slot_fills?: Json | null
          source_kind?: string | null
          source_url?: string | null
          topic?: string | null
          transcript?: string | null
          views?: number | null
          why_it_works?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trend_items_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trend_items_format_id_fkey"
            columns: ["format_id"]
            isOneToOne: false
            referencedRelation: "formats"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trend_items_labeled_by_fkey"
            columns: ["labeled_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trend_items_labeled_by_fkey"
            columns: ["labeled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_blocks: {
        Row: {
          blocked_company_id: string | null
          blocked_user_id: string | null
          blocker_id: string
          created_at: string
          id: string
          label: string | null
        }
        ComputedFields: never
        Insert: {
          blocked_company_id?: string | null
          blocked_user_id?: string | null
          blocker_id?: string
          created_at?: string
          id?: string
          label?: string | null
        }
        Update: {
          blocked_company_id?: string | null
          blocked_user_id?: string | null
          blocker_id?: string
          created_at?: string
          id?: string
          label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocked_company_id_fkey"
            columns: ["blocked_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocked_user_id_fkey"
            columns: ["blocked_user_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocked_user_id_fkey"
            columns: ["blocked_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      view_flags: {
        Row: {
          assignment_id: string | null
          company_id: string
          created_at: string
          creator_id: string | null
          engaged: number
          gained: number
          id: string
          likes: number
          platform: string | null
          post_id: string
          reason: string
          resolved_at: string | null
          resolved_by: string | null
          status: string
          usual_views: number | null
          views: number
          window_hours: number
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          company_id: string
          created_at?: string
          creator_id?: string | null
          engaged?: number
          gained: number
          id?: string
          likes?: number
          platform?: string | null
          post_id: string
          reason: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          usual_views?: number | null
          views: number
          window_hours: number
        }
        Update: {
          assignment_id?: string | null
          company_id?: string
          created_at?: string
          creator_id?: string | null
          engaged?: number
          gained?: number
          id?: string
          likes?: number
          platform?: string | null
          post_id?: string
          reason?: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          usual_views?: number | null
          views?: number
          window_hours?: number
        }
        Relationships: [
          {
            foreignKeyName: "view_flags_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "view_flags_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vocabulary: {
        Row: {
          company_id: string
          created_at: string | null
          id: string
          phrase: string
          source: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string | null
          id?: string
          phrase: string
          source: string
        }
        Update: {
          company_id?: string
          created_at?: string | null
          id?: string
          phrase?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "vocabulary_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_ledger: {
        Row: {
          amount_cents: number
          assignment_id: string | null
          company_id: string
          created_at: string | null
          creator_id: string
          id: string
          kind: string
          mercury_payout_id: string | null
          note: string | null
          pay_part: string | null
          payout_id: string | null
          post_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          assignment_id?: string | null
          company_id: string
          created_at?: string | null
          creator_id: string
          id?: string
          kind: string
          mercury_payout_id?: string | null
          note?: string | null
          pay_part?: string | null
          payout_id?: string | null
          post_id?: string | null
        }
        Update: {
          amount_cents?: number
          assignment_id?: string | null
          company_id?: string
          created_at?: string | null
          creator_id?: string
          id?: string
          kind?: string
          mercury_payout_id?: string | null
          note?: string | null
          pay_part?: string | null
          payout_id?: string | null
          post_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wallet_ledger_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_mercury_payout_id_fkey"
            columns: ["mercury_payout_id"]
            isOneToOne: false
            referencedRelation: "mercury_payouts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "payouts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_ledger_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      weekly_batches: {
        Row: {
          company_id: string
          generated_at: string | null
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          generated_at?: string | null
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status: string
          week_start: string
        }
        Update: {
          company_id?: string
          generated_at?: string | null
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "weekly_batches_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "weekly_batches_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "company_roster"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "weekly_batches_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      company_roster: {
        Row: {
          active_company_id: string | null
          active_role: string | null
          available: boolean | null
          avatar_path: string | null
          baseline_primary_signal: number | null
          baseline_updated_at: string | null
          bio_facts: Json | null
          birthday: string | null
          can_create: boolean | null
          can_film_with_second_person: boolean | null
          company_id: string | null
          created_at: string | null
          credential_line: string | null
          expo_push_token: string | null
          full_name: string | null
          has_credential: boolean | null
          has_scar_tissue: boolean | null
          has_transformation: boolean | null
          id: string | null
          joined_at: string | null
          last_active_at: string | null
          lives_the_identity: boolean | null
          member_permissions: Json | null
          member_role: string | null
          on_camera_comfortable: boolean | null
          onboarded: boolean | null
          onboarding_answers: Json | null
          phone: string | null
          script_mode: string | null
          upload_post_profile: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_company_id_fkey"
            columns: ["active_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      accept_signed_application: {
        Args: {
          p_decided_by: string
          p_id: string
          p_note?: string
          p_start_date?: string
        }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      accept_terms: {
        Args: { p_audience: string; p_company_id?: string; p_version: string }
        Returns: undefined
      }
      active_membership_can_create: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      active_membership_role: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      add_listing_reference: {
        Args: {
          p_formats: string[]
          p_id: string
          p_note: string
          p_url: string
        }
        Returns: string[]
      }
      agreement_on: {
        Args: { p_company: string; p_creator: string; p_day: string }
        Returns: string
      }
      agreement_updates_sweep: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      answer_my_invite: {
        Args: { p_accept: boolean; p_invite_id: string }
        Returns: string
      }
      application_messages: {
        Args: { p_application: string }
        Returns: {
          body: string
          created_at: string
          from_company: boolean
          id: string
          mine: boolean
          read_at: string
        }[]
      }
      application_side: { Args: { p_application: string }; Returns: string }
      application_unread: {
        Args: { p_applications: string[] }
        Returns: {
          application_id: string
          unread: number
        }[]
      }
      apply_invite_membership: {
        Args: { p_invite_id: string; p_profile_id: string }
        Returns: boolean
      }
      apply_to_listing: {
        Args: {
          p_listing_id: string
          p_note?: string
          p_signature?: string
          p_signed_name?: string
        }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      approve_application: {
        Args: { p_id: string; p_note?: string }
        Returns: {
          answers: NonNullable<Json>
          chat: NonNullable<Json>
          company_id: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string | null
          full_name: string | null
          guest_id: string | null
          id: string
          kind: string
          status: string
          submitted_at: string | null
          updated_at: string
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assignment_pay_rates: {
        Args: { p_company: string; p_creator: string }
        Returns: Json
      }
      assignment_post_pay: {
        Args: {
          p_assignment: Omit<
            Database["public"]["Tables"]["assignments"]["Row"],
            Database["public"]["Tables"]["assignments"]["ComputedFields"]
          >
        }
        Returns: number
      }
      assignment_publish_at: {
        Args: { p_assignment_id: string }
        Returns: string
      }
      attest_creator_legal: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      blocked_either: {
        Args: { p_a: string; p_b: string; p_b_company?: string }
        Returns: boolean
      }
      brain_survey_put_answer: {
        Args: { p_answer: Json; p_company: string; p_key: string }
        Returns: undefined
      }
      brain_survey_set_answer_facts: {
        Args: {
          p_answered_at: string
          p_company: string
          p_fact_ids: Json
          p_key: string
        }
        Returns: undefined
      }
      brief_snapshot_json: { Args: { p_brief_id: string }; Returns: Json }
      campaign_creators: {
        Args: { p_company_id: string }
        Returns: {
          full_name: string
          id: string
        }[]
      }
      campaign_notify_at: { Args: { p_drop_date: string }; Returns: string }
      campaign_terms_changed: {
        Args: {
          p_actor: string
          p_new: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
          p_old: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
          p_request: string
          p_start: string
          p_via: string
        }
        Returns: string
      }
      campaign_terms_preview: {
        Args: { p_listing_id: string; p_patch: Json }
        Returns: Json
      }
      campaign_terms_status: { Args: { p_listing_id: string }; Returns: Json }
      can_access_manager_chat: { Args: { p_chat_id: string }; Returns: boolean }
      can_create: { Args: Record<PropertyKey, never>; Returns: boolean }
      can_create_in: { Args: { p_company_id: string }; Returns: boolean }
      can_email_sign_in: { Args: { p_email: string }; Returns: boolean }
      can_post_in_manager_chat: {
        Args: { p_chat_id: string }
        Returns: boolean
      }
      cancel_leave_request: {
        Args: { p_company_id: string }
        Returns: undefined
      }
      cents_label: { Args: { p_cents: number }; Returns: string }
      chat_media_chat_id: { Args: { object_name: string }; Returns: string }
      claim_link_invite: { Args: { p_token: string }; Returns: string }
      claim_pending_invite: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_company_id: string | null
          available: boolean
          avatar_path: string | null
          baseline_primary_signal: number | null
          baseline_updated_at: string | null
          bio_facts: NonNullable<Json>
          birthday: string | null
          can_create: boolean
          can_film_with_second_person: boolean
          created_at: string | null
          credential_line: string | null
          expo_push_token: string | null
          full_name: string | null
          has_credential: boolean
          has_scar_tissue: boolean
          has_transformation: boolean
          id: string
          lives_the_identity: boolean
          notification_prefs: NonNullable<Json>
          on_camera_comfortable: boolean
          onboarded: boolean | null
          onboarding_answers: NonNullable<Json>
          phone: string | null
          role: string
          script_mode: string
          timezone: string | null
          upload_post_profile: string | null
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_post_milestone: {
        Args: { p_post_id: string; p_threshold: number }
        Returns: boolean
      }
      claim_post_variant: {
        Args: { p_library_brief_id: string }
        Returns: {
          clips: Json | null
          company_id: string
          created_at: string
          creator_id: string
          library_brief_id: string
          long_text: string | null
          sig: string | null
          slot: number
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "post_variants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      close_company_listings: {
        Args: { p_company: string }
        Returns: undefined
      }
      compact_post_metrics: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      company_ai_spend: {
        Args: { p_company: string }
        Returns: {
          cap: number
          spent: number
        }[]
      }
      company_attention: { Args: { p_company_id: string }; Returns: Json }
      company_can_post: { Args: { p_company: string }; Returns: boolean }
      company_creator_link: {
        Args: { p_company_id: string; p_reset?: boolean }
        Returns: string
      }
      company_creator_timezones: {
        Args: { p_company_id: string }
        Returns: {
          creator_id: string
          timezone: string
        }[]
      }
      company_local_date: { Args: { p_company_id: string }; Returns: string }
      company_pay_rates: { Args: { p_company_id: string }; Returns: Json }
      company_post_funds: {
        Args: { p_company: string; p_except?: string }
        Returns: number
      }
      company_posting_start: { Args: { p_company: string }; Returns: string }
      company_status_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          brief_due: boolean
          company_id: string
          fix: number
          is_active: boolean
          line: string
          logo_path: string
          name: string
          review: number
          role: string
          shoot: number
          unread: number
          waiting: number
        }[]
      }
      confirm_own_accounts: {
        Args: { p_company_id: string; p_instagram: string; p_tiktok: string }
        Returns: boolean
      }
      contract_core: { Args: { p_body: string }; Returns: string }
      copy_brief_into: {
        Args: { p_source_brief_id: string; p_target_brief_id: string }
        Returns: undefined
      }
      creator_assignment_for_brief: {
        Args: { p_brief_id: string }
        Returns: string
      }
      creator_campaigns: {
        Args: Record<PropertyKey, never>
        Returns: {
          application_id: string
          application_status: string
          company_id: string
          company_name: string
          earned_month_cents: number
          earned_total_cents: number
          in_review: number
          invite_message: string
          is_active: boolean
          kind: string
          listing_id: string
          logo_path: string
          posted: number
          posts_per_week: number
          since: string
          start_date: string
          title: string
          to_fix: number
          to_make: number
          unread: number
        }[]
      }
      creator_contract: {
        Args: {
          p_creator: string
          p_listing: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
        }
        Returns: string
      }
      creator_earnings_by_company: {
        Args: Record<PropertyKey, never>
        Returns: {
          available_cents: number
          company_id: string
          earned_cents: number
          is_total: boolean
          logo_path: string
          name: string
          pending_cents: number
        }[]
      }
      creator_edit_segment_boxes: {
        Args: { p_boxes: Json; p_segment_id: string }
        Returns: undefined
      }
      creator_identity_ready: { Args: { p_user: string }; Returns: boolean }
      creator_legal_ready: { Args: { p_user: string }; Returns: boolean }
      creator_link_new_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      creator_pay_rates: { Args: Record<PropertyKey, never>; Returns: Json }
      creator_place_segment: {
        Args: {
          p_box_id?: string
          p_box_x?: number
          p_box_y?: number
          p_screenshot_width?: number
          p_screenshot_x?: number
          p_screenshot_y?: number
          p_segment_id: string
        }
        Returns: undefined
      }
      creator_place_subtitles: {
        Args: { p_brief_id: string; p_y: number }
        Returns: undefined
      }
      creator_profile_extras: { Args: { p_creator_id: string }; Returns: Json }
      creator_push_name: { Args: { p_uid: string }; Returns: string }
      creator_push_pronoun: { Args: { p_uid: string }; Returns: string }
      creator_remove_slide: {
        Args: { p_segment_id: string }
        Returns: undefined
      }
      creator_style_brief_boxes: {
        Args: { p_bg: boolean; p_brief_id: string; p_color: string }
        Returns: undefined
      }
      creator_style_segment_box: {
        Args: {
          p_bg: boolean
          p_box_id: string
          p_color: string
          p_segment_id: string
        }
        Returns: undefined
      }
      credit_company_balance: {
        Args: {
          p_cents: number
          p_company: string
          p_invoice?: string
          p_kind: string
        }
        Returns: boolean
      }
      current_company_id: { Args: Record<PropertyKey, never>; Returns: string }
      current_role: { Args: Record<PropertyKey, never>; Returns: string }
      decide_marketplace_application: {
        Args: {
          p_accept: boolean
          p_id: string
          p_note?: string
          p_start_date?: string
        }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      default_creator_contract: {
        Args: {
          p_company: string
          p_posts_per_week: number
          p_start_days: number
        }
        Returns: string
      }
      default_member_permissions: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      delete_message: {
        Args: { p_id: string; p_kind: string }
        Returns: undefined
      }
      discard_creator_post: {
        Args: { p_assignment_id: string }
        Returns: undefined
      }
      enable_creator_for_active_company: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_company_id: string | null
          available: boolean
          avatar_path: string | null
          baseline_primary_signal: number | null
          baseline_updated_at: string | null
          bio_facts: NonNullable<Json>
          birthday: string | null
          can_create: boolean
          can_film_with_second_person: boolean
          created_at: string | null
          credential_line: string | null
          expo_push_token: string | null
          full_name: string | null
          has_credential: boolean
          has_scar_tissue: boolean
          has_transformation: boolean
          id: string
          lives_the_identity: boolean
          notification_prefs: NonNullable<Json>
          on_camera_comfortable: boolean
          onboarded: boolean | null
          onboarding_answers: NonNullable<Json>
          phone: string | null
          role: string
          script_mode: string
          timezone: string | null
          upload_post_profile: string | null
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      ensure_marketplace_listing: {
        Args: Record<PropertyKey, never>
        Returns: {
          about: string | null
          brand_color: string | null
          cents_per_1k_views: number
          company_id: string
          contract_body: string
          contract_title: string
          contract_version: number
          created_at: string
          created_by: string | null
          extra_terms: string | null
          id: string
          instagram: string | null
          min_age: number
          min_views: number
          niches: string[]
          opened_at: string | null
          platforms: string[]
          post_days: number[]
          post_formats: string[]
          posts_per_day_max: number
          posts_per_day_min: number
          posts_per_week: number
          requirements: string | null
          spots: number | null
          start_days: number
          static_post_cents: number
          status: string
          tagline: string | null
          terms_by_noni: boolean
          tiktok: string | null
          title: string
          type_rates: NonNullable<Json>
          updated_at: string
          video_post_cents: number
          view_pay_cap_cents: number
          website: string | null
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      erase_personal_data: { Args: { p_user: string }; Returns: undefined }
      erase_rows: {
        Args: { p_table: string; p_user: string; p_where: string }
        Returns: undefined
      }
      full_member_permissions: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_supabase_refresh_token: {
        Args: { p_company: string }
        Returns: string
      }
      hand_over_company: {
        Args: { p_company: string; p_from: string; p_to: string }
        Returns: undefined
      }
      has_permission: { Args: { p_key: string }; Returns: boolean }
      has_signed_agreement: {
        Args: { p_company: string; p_creator: string }
        Returns: boolean
      }
      hook_require_invite: { Args: { event: Json }; Returns: Json }
      invite_creator_to_listing: {
        Args: { p_creator_id: string; p_listing_id: string; p_message?: string }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_all_company_manager: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_campaign_manager: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_company_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_demo_company: { Args: { p_company_id: string }; Returns: boolean }
      is_manager_of: { Args: { p_company_id: string }; Returns: boolean }
      is_member_of: { Args: { p_company_id: string }; Returns: boolean }
      is_platform_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_preview_company: { Args: { p_company_id: string }; Returns: boolean }
      is_unpaid_creator: {
        Args: { p_company: string; p_creator: string }
        Returns: boolean
      }
      label_trend: {
        Args: { p_label?: string; p_reason?: string; p_trend_id: string }
        Returns: undefined
      }
      leave_campaign: { Args: { p_company_id: string }; Returns: undefined }
      leave_requests_sweep: { Args: Record<PropertyKey, never>; Returns: Json }
      library_brief_post_copy: {
        Args: { p_company_id: string; p_library_brief_id: string }
        Returns: {
          caption: string
          hashtags: string[]
          search_phrase: string
        }[]
      }
      library_our_posts: {
        Args: {
          p_creator_id?: string
          p_days?: number
          p_limit?: number
          p_offset?: number
          p_post_type_id?: string
          p_search?: string
          p_sort?: string
        }
        Returns: {
          brief_id: string
          comments: number
          creator_id: string
          creator_name: string
          family: string
          hook: string
          library_item_id: string
          likes: number
          metrics_fetched_at: string
          platform: string
          post_id: string
          post_type_id: string
          post_type_key: string
          post_type_label: string
          post_url: string
          posted_at: string
          saves: number
          thumbnail_url: string
          title: string
          used_count: number
          views: number
        }[]
      }
      listing_briefs: {
        Args: { p_listing_id: string }
        Returns: {
          notes: string
          title: string
          type: string
        }[]
      }
      listing_color: { Args: { p_name: string }; Returns: string }
      listing_contract: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
          p_company: string
        }
        Returns: string
      }
      listing_pay_terms: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      listing_terms: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      listing_top_posts: {
        Args: { p_listing_id: string }
        Returns: {
          instagram_url: string
          posted_at: string
          tiktok_url: string
          views: number
        }[]
      }
      listing_with_terms: {
        Args: {
          l: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
          p_floors: boolean
          p_patch: Json
        }
        Returns: {
          about: string | null
          brand_color: string | null
          cents_per_1k_views: number
          company_id: string
          contract_body: string
          contract_title: string
          contract_version: number
          created_at: string
          created_by: string | null
          extra_terms: string | null
          id: string
          instagram: string | null
          min_age: number
          min_views: number
          niches: string[]
          opened_at: string | null
          platforms: string[]
          post_days: number[]
          post_formats: string[]
          posts_per_day_max: number
          posts_per_day_min: number
          posts_per_week: number
          requirements: string | null
          spots: number | null
          start_days: number
          static_post_cents: number
          status: string
          tagline: string | null
          terms_by_noni: boolean
          tiktok: string | null
          title: string
          type_rates: NonNullable<Json>
          updated_at: string
          video_post_cents: number
          view_pay_cap_cents: number
          website: string | null
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mark_all_notifications_read: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      mark_notification_read: { Args: { p_id: string }; Returns: undefined }
      marketplace_creator_rows: {
        Args: { p_company_id: string; p_listing_id: string }
        Returns: {
          age: number
          application_id: string
          application_note: string
          application_origin: string
          application_status: string
          applied_at: string
          avatar_path: string
          best_campaign: string
          bio: string
          campaigns_done: string
          companies_count: number
          country: string
          creator_id: string
          experience: string
          followers: number
          full_name: string
          gender: string
          instagram: string
          instagram_followers: number
          is_member: boolean
          joined_at: string
          languages: string[]
          location: string
          match_ai: boolean
          match_reason: string
          match_score: number
          niches: string[]
          on_camera: string
          portfolio: Json
          posts_live: number
          signed_at: string
          signed_name: string
          start_date: string
          styles: string[]
          tiktok: string
          tiktok_followers: number
          total_earned_cents: number
          total_views: number
          weekly_capacity: string
          youtube: string
          youtube_followers: number
        }[]
      }
      marketplace_creators: {
        Args: {
          p_experience?: string
          p_gender?: string
          p_limit?: number
          p_listing_id?: string
          p_max_age?: number
          p_min_age?: number
          p_min_earned_cents?: number
          p_min_followers?: number
          p_min_views?: number
          p_niches?: string[]
          p_offset?: number
          p_scope?: string
          p_search?: string
          p_sort?: string
        }
        Returns: Json
      }
      marketplace_feed: {
        Args: Record<PropertyKey, never>
        Returns: {
          about: string
          application_id: string
          application_origin: string
          application_status: string
          brand_color: string
          brief_count: number
          cents_per_1k_views: number
          company_id: string
          company_instagram: string
          company_name: string
          company_tiktok: string
          company_website: string
          contract_body: string
          contract_title: string
          contract_version: number
          creator_count: number
          decision_note: string
          id: string
          invite_message: string
          is_member: boolean
          logo_path: string
          min_age: number
          min_views: number
          niche_overlap: number
          niches: string[]
          opened_at: string
          platforms: string[]
          posts_per_day_max: number
          posts_per_day_min: number
          posts_per_week: number
          requirements: string
          signed_at: string
          spots: number
          spots_left: number
          start_date: string
          start_days: number
          static_post_cents: number
          status: string
          tagline: string
          title: string
          video_post_cents: number
          view_pay_cap_cents: number
        }[]
      }
      marketplace_join: {
        Args: { p_company_id: string; p_creator_id: string }
        Returns: undefined
      }
      marketplace_manager_ids: {
        Args: { p_company_id: string }
        Returns: string[]
      }
      marketplace_notify: {
        Args: {
          p_body: string
          p_company_id: string
          p_data: Json
          p_event: string
          p_link: string
          p_profile_ids: string[]
          p_title: string
        }
        Returns: undefined
      }
      match_brain: {
        Args: {
          p_company: string
          p_embedding: string
          p_limit?: number
          p_query: string
          p_types?: string[]
        }
        Returns: {
          authority_tier: number
          confidence: number
          data: Json
          entity_type: string
          freshness: string
          id: string
          key: string
          recheck_after: string
          score: number
          sources: Json
          status: string
          title: string
          usage: string
          valid_until: string
        }[]
      }
      match_brain_chunks: {
        Args: {
          p_company: string
          p_embedding: string
          p_limit?: number
          p_max_tier?: number
          p_query: string
        }
        Returns: {
          authority_tier: number
          id: string
          idx: number
          score: number
          source_id: string
          source_kind: string
          source_title: string
          source_url: string
          text: string
        }[]
      }
      member_role: { Args: { p_company_id: string }; Returns: string }
      my_agreement_updates: { Args: Record<PropertyKey, never>; Returns: Json }
      my_campaign_setup: { Args: { p_company_id: string }; Returns: Json }
      my_companies: {
        Args: Record<PropertyKey, never>
        Returns: {
          attention: Json
          can_create: boolean
          company_id: string
          is_active: boolean
          joined_at: string
          last_active_at: string
          logo_path: string
          name: string
          permissions: Json
          role: string
          slug: string
        }[]
      }
      my_legal_status: { Args: Record<PropertyKey, never>; Returns: Json }
      my_pending_invites: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          company_name: string
          id: string
          logo_path: string
        }[]
      }
      next_post_day: {
        Args: { p_company: string; p_from: string }
        Returns: string
      }
      noni_mark_read: { Args: Record<PropertyKey, never>; Returns: undefined }
      noni_welcome: { Args: Record<PropertyKey, never>; Returns: undefined }
      notifications_feed: {
        Args: { p_before?: string; p_limit?: number }
        Returns: {
          body: string
          company_id: string
          company_logo_path: string
          company_name: string
          created_at: string
          data: Json
          deep_link: string
          event: string
          id: string
          read_at: string
          title: string
        }[]
      }
      notify_company_admins: {
        Args: {
          p_company_id: string
          p_creator_id: string
          p_kind: string
          p_name: string
          p_note: string
        }
        Returns: undefined
      }
      ops_close_terms_request: {
        Args: { p_actor: string; p_id: string; p_reply: string }
        Returns: undefined
      }
      ops_delete_company: { Args: { p_company_id: string }; Returns: boolean }
      ops_grant_test_credits: {
        Args: { p_cents: number; p_company: string }
        Returns: Json
      }
      ops_save_campaign_terms: {
        Args: {
          p_actor: string
          p_listing_id: string
          p_request_id?: string
          p_starts_on: string
          p_terms: Json
        }
        Returns: Json
      }
      ops_simulate_post_views: {
        Args: { p_post: string; p_views: number }
        Returns: Json
      }
      pay_assignment: {
        Args: {
          p_assignment: string
          p_best_post_views?: number
          p_post_id?: string
          p_views: number
        }
        Returns: Json
      }
      pick_assignment_publish_slot: {
        Args: {
          p_assignment_id: string
          p_company: string
          p_creator: string
          p_scheduled: string
        }
        Returns: string
      }
      post_day_for_slot: { Args: { p_slot: string }; Returns: string }
      post_days_label: { Args: { p_days: number[] }; Returns: string }
      post_pay_key: {
        Args: {
          p_assignment: Omit<
            Database["public"]["Tables"]["assignments"]["Row"],
            Database["public"]["Tables"]["assignments"]["ComputedFields"]
          >
        }
        Returns: string
      }
      post_variant_sig: {
        Args: { p_clips: Json; p_long_text: string }
        Returns: string
      }
      posts_due_for_metrics: {
        Args: { p_limit: number }
        Returns: {
          id: string
          platform: string
          post_url: string
          provider_post_id: string
          upload_post_profile: string
        }[]
      }
      prepare_account_deletion: { Args: { p_user: string }; Returns: boolean }
      profile_in_company: {
        Args: { p_company_id: string; p_profile_id: string }
        Returns: boolean
      }
      publish_campaign_assignments: {
        Args: { p_assignments: Json; p_campaign_id: string }
        Returns: number
      }
      raise_view_flag: {
        Args: {
          p_engaged: number
          p_gained: number
          p_likes: number
          p_post: string
          p_reason: string
          p_usual: number
          p_views: number
          p_window_hours: number
        }
        Returns: Json
      }
      record_post_metrics: {
        Args: {
          p_comments: number
          p_likes: number
          p_post: string
          p_saves: number
          p_shares: number
          p_views: number
        }
        Returns: number
      }
      record_signups: {
        Args: { p_company: string; p_mode: string; p_rows: Json }
        Returns: number
      }
      record_streak_approval: {
        Args: { p_company: string; p_creator: string; p_day?: string }
        Returns: Json
      }
      refresh_signups: {
        Args: { p_company: string; p_from: string }
        Returns: undefined
      }
      reject_application: {
        Args: { p_id: string; p_note?: string }
        Returns: {
          answers: NonNullable<Json>
          chat: NonNullable<Json>
          company_id: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string | null
          full_name: string | null
          guest_id: string | null
          id: string
          kind: string
          status: string
          submitted_at: string | null
          updated_at: string
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      release_creator: { Args: { p_request_id: string }; Returns: undefined }
      remind_agreement_updates: {
        Args: { p_change_id: string }
        Returns: number
      }
      remove_creator: { Args: { p_creator_id: string }; Returns: undefined }
      rename_creator_post: {
        Args: { p_assignment_id: string; p_title: string }
        Returns: undefined
      }
      replace_signup_snapshot: {
        Args: { p_company: string; p_project_ref: string; p_rows: Json }
        Returns: undefined
      }
      report_setup_step: {
        Args: { p_company: string; p_step: string; p_waiting?: boolean }
        Returns: undefined
      }
      request_leave: {
        Args: { p_company_id: string; p_reason: string }
        Returns: string
      }
      request_terms_change: {
        Args: { p_body: string }
        Returns: {
          body: string
          change_id: string | null
          company_id: string
          created_at: string
          handled_at: string | null
          handled_by: string | null
          id: string
          listing_id: string | null
          reply: string | null
          requested_by: string | null
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "terms_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reset_broken_streaks: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      resolve_view_flag: {
        Args: { p_flag: string; p_status: string }
        Returns: undefined
      }
      restart_onboarding: {
        Args: { p_company: string; p_user: string }
        Returns: undefined
      }
      roll_waiting_posts: { Args: Record<PropertyKey, never>; Returns: number }
      save_creator_legal: {
        Args: {
          p_address_line1: string
          p_address_line2: string
          p_attest: boolean
          p_city: string
          p_country: string
          p_date_of_birth: string
          p_first_name: string
          p_last_name: string
          p_postal_code: string
          p_region: string
        }
        Returns: {
          address_line1: string | null
          address_line2: string | null
          attested_at: string | null
          city: string | null
          completed_at: string | null
          country: string
          created_at: string
          date_of_birth: string | null
          identity_error: string | null
          identity_name_match: boolean | null
          identity_session_id: string | null
          identity_status: string
          identity_verified_at: string | null
          legal_first_name: string | null
          legal_last_name: string | null
          postal_code: string | null
          region: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "creator_legal"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_creator_profile: {
        Args: { p_patch: Json }
        Returns: {
          best_campaign: string | null
          bio: string | null
          birth_year: number | null
          campaigns_done: string | null
          country: string | null
          created_at: string
          experience: string | null
          found_via: string | null
          gender: string | null
          instagram: string | null
          instagram_followers: number | null
          languages: string[]
          linkedin: string | null
          listed: boolean
          location: string | null
          niches: string[]
          on_camera: string | null
          portfolio: NonNullable<Json>
          styles: string[]
          tiktok: string | null
          tiktok_followers: number | null
          updated_at: string
          user_id: string
          weekly_capacity: string | null
          x: string | null
          youtube: string | null
          youtube_followers: number | null
        }
        SetofOptions: {
          from: "*"
          to: "creator_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_marketplace_listing: {
        Args: { p_id: string; p_patch: Json }
        Returns: {
          about: string | null
          brand_color: string | null
          cents_per_1k_views: number
          company_id: string
          contract_body: string
          contract_title: string
          contract_version: number
          created_at: string
          created_by: string | null
          extra_terms: string | null
          id: string
          instagram: string | null
          min_age: number
          min_views: number
          niches: string[]
          opened_at: string | null
          platforms: string[]
          post_days: number[]
          post_formats: string[]
          posts_per_day_max: number
          posts_per_day_min: number
          posts_per_week: number
          requirements: string | null
          spots: number | null
          start_days: number
          static_post_cents: number
          status: string
          tagline: string | null
          terms_by_noni: boolean
          tiktok: string | null
          title: string
          type_rates: NonNullable<Json>
          updated_at: string
          video_post_cents: number
          view_pay_cap_cents: number
          website: string | null
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_post_variant: {
        Args: {
          p_clips?: Json
          p_force?: boolean
          p_library_brief_id: string
          p_long_text?: string
        }
        Returns: {
          clips: Json | null
          company_id: string
          created_at: string
          creator_id: string
          library_brief_id: string
          long_text: string | null
          sig: string | null
          slot: number
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "post_variants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      schedule_assignment_publish: {
        Args: { p_assignment_id: string }
        Returns: string
      }
      schedule_assignment_publish_system: {
        Args: { p_assignment_id: string }
        Returns: string
      }
      scout_claim: { Args: { p_code?: string; p_slug: string }; Returns: Json }
      scout_join_page: { Args: { p_slug: string }; Returns: Json }
      scout_join_slug: { Args: { p_company_id: string }; Returns: string }
      scout_kept_for: { Args: { p_company: string }; Returns: string }
      scout_pool_search: {
        Args: {
          p_ages: string[]
          p_company_id: string
          p_genders: string[]
          p_kinds: string[]
          p_limit: number
          p_max: number
          p_min: number
          p_on_camera: boolean
          p_platforms: string[]
          p_topics: string[]
        }
        Returns: {
          age: string | null
          avatar_url: string | null
          bio: string | null
          classified_at: string | null
          created_at: string
          email: string | null
          engagement_rate: number | null
          followers: number | null
          gender: string | null
          handle: string
          id: string
          is_person: boolean | null
          kind: string | null
          last_post_at: string | null
          likely_minor: boolean
          median_views: number | null
          name: string | null
          on_camera: boolean | null
          platform: string
          posts_per_week: number | null
          read_at: string
          search: unknown
          search_text: string
          topics: string[]
          updated_at: string
          videos: NonNullable<Json>
        }[]
        SetofOptions: {
          from: "*"
          to: "scout_pool"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      scout_restore_kept: { Args: { p_run: string }; Returns: number }
      scout_save_sender: {
        Args: { p_phone: string; p_title?: string }
        Returns: undefined
      }
      scout_update_creator: {
        Args: { p_dm?: string; p_id: string; p_status?: string }
        Returns: undefined
      }
      seed_company_post_types: {
        Args: { p_company_id: string }
        Returns: undefined
      }
      seed_setup_progress: { Args: Record<PropertyKey, never>; Returns: number }
      segment_for_assignment: {
        Args: { p_assignment_id: string; p_segment_id: string }
        Returns: {
          brief_id: string
          company_id: string
          created_at: string
          id: string
          kind: string
          layout: string
          overlay_style: NonNullable<Json>
          overlay_text: string | null
          screenshot_url: string | null
          screenshot_width: number | null
          screenshot_x: number | null
          screenshot_y: number | null
          show_on_screen: boolean
          slot_index: number
          talking_point_index: number | null
          text_y: number | null
        }
        SetofOptions: {
          from: "*"
          to: "brief_segments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      send_application_message: {
        Args: { p_application: string; p_body: string }
        Returns: {
          application_id: string
          body: string
          company_id: string
          created_at: string
          from_company: boolean
          id: string
          read_at: string | null
          sender_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_messages"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_active_company: {
        Args: { p_company_id: string }
        Returns: {
          admin_role: string | null
          created_at: string | null
          creator_count: number
          creator_link_code: string | null
          does_ugc: boolean
          id: string
          intake: NonNullable<Json>
          join_slug: string | null
          logo_path: string | null
          manager_count: number
          name: string
          onboarded_at: string | null
          onboarding_chat: NonNullable<Json>
          onboarding_options: NonNullable<Json>
          payout_test_mode: boolean
          payouts_enabled: boolean
          self_is_manager: boolean
          settings: Json | null
          slug: string
          website: string | null
        }
        SetofOptions: {
          from: "*"
          to: "companies"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_creator_post_day: {
        Args: { p_assignment_id: string; p_day: string }
        Returns: {
          agreement_id: string | null
          base_paid_cents: number
          bounty_amount_cents: number | null
          bounty_credited_at: string | null
          brief_id: string
          campaign_id: string | null
          caption: string | null
          company_id: string
          created_at: string | null
          creator_id: string
          id: string
          library_brief_id: string | null
          metrics: Json | null
          music_approved_at: string | null
          music_approved_by: string | null
          music_marked_by_creator_at: string | null
          paid_views: number
          pay_terms: Json | null
          post_day: string | null
          post_url: string | null
          publish_at: string | null
          publish_attempts: number
          publish_claimed_at: string | null
          publish_error: string | null
          scheduled_date: string
          slides_variant: Json | null
          slot_index: number
          status: string
          storage_cleaned_at: string | null
          submission_id: string | null
          task_id: string | null
          view_paid_cents: number
        }
        SetofOptions: {
          from: "*"
          to: "assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_listing_post_formats: {
        Args: { p_formats: string[]; p_id: string }
        Returns: string[]
      }
      set_notification_pref: {
        Args: { p_key: string; p_on: boolean }
        Returns: Json
      }
      set_supabase_refresh_token: {
        Args: { p_company: string; p_token: string }
        Returns: undefined
      }
      shares_company_with: { Args: { p_profile_id: string }; Returns: boolean }
      short_days: { Args: { p_label: string }; Returns: string }
      sign_agreement_update: {
        Args: { p_id: string; p_signature?: string; p_signed_name: string }
        Returns: Json
      }
      sign_creator_agreement: {
        Args: {
          p_application_id: string
          p_signature?: string
          p_signed_name: string
        }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      signature_name_key: { Args: { p_name: string }; Returns: string }
      signup_tracking_on: { Args: Record<PropertyKey, never>; Returns: boolean }
      site_address: { Args: { p_value: string }; Returns: string }
      site_host: { Args: { p_site: string }; Returns: string }
      slot_publish_time: {
        Args: { p_rank: number; p_total: number }
        Returns: string
      }
      snapshot_ai_brief: {
        Args: { p_brief_id: string; p_source_kind: string }
        Returns: string
      }
      social_handle: { Args: { p_value: string }; Returns: string }
      spend_company_credits_for_earning: {
        Args: {
          p_assignment: string
          p_company: string
          p_creator: string
          p_gross_cents: number
          p_kind: string
          p_post_id?: string
        }
        Returns: Json
      }
      start_campaign_agreement: {
        Args: { p_company_id: string }
        Returns: Json
      }
      start_creator_post: {
        Args: {
          p_company_id: string
          p_format: string
          p_library_brief_id?: string
          p_title: string
        }
        Returns: {
          agreement_id: string | null
          base_paid_cents: number
          bounty_amount_cents: number | null
          bounty_credited_at: string | null
          brief_id: string
          campaign_id: string | null
          caption: string | null
          company_id: string
          created_at: string | null
          creator_id: string
          id: string
          library_brief_id: string | null
          metrics: Json | null
          music_approved_at: string | null
          music_approved_by: string | null
          music_marked_by_creator_at: string | null
          paid_views: number
          pay_terms: Json | null
          post_day: string | null
          post_url: string | null
          publish_at: string | null
          publish_attempts: number
          publish_claimed_at: string | null
          publish_error: string | null
          scheduled_date: string
          slides_variant: Json | null
          slot_index: number
          status: string
          storage_cleaned_at: string | null
          submission_id: string | null
          task_id: string | null
          view_paid_cents: number
        }
        SetofOptions: {
          from: "*"
          to: "assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      start_warmup: { Args: { p_company_id: string }; Returns: string }
      storage_sweep_list: {
        Args: { p_limit?: number }
        Returns: {
          bucket: string
          name: string
        }[]
      }
      streak_bonus_cents: {
        Args: { p_days: number; p_settings: Json }
        Returns: number
      }
      streak_day_complete: {
        Args: { p_company: string; p_creator: string; p_day: string }
        Returns: boolean
      }
      streak_missed_days: {
        Args: {
          p_after: string
          p_before: string
          p_company: string
          p_creator: string
        }
        Returns: number
      }
      stripe_connected_at: { Args: Record<PropertyKey, never>; Returns: string }
      switch_active_company: {
        Args: { p_company_id: string }
        Returns: {
          active_company_id: string | null
          available: boolean
          avatar_path: string | null
          baseline_primary_signal: number | null
          baseline_updated_at: string | null
          bio_facts: NonNullable<Json>
          birthday: string | null
          can_create: boolean
          can_film_with_second_person: boolean
          created_at: string | null
          credential_line: string | null
          expo_push_token: string | null
          full_name: string | null
          has_credential: boolean
          has_scar_tissue: boolean
          has_transformation: boolean
          id: string
          lives_the_identity: boolean
          notification_prefs: NonNullable<Json>
          on_camera_comfortable: boolean
          onboarded: boolean | null
          onboarding_answers: NonNullable<Json>
          phone: string | null
          role: string
          script_mode: string
          timezone: string | null
          upload_post_profile: string | null
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sync_brief_segments: {
        Args: { p_brief_id: string; p_company_id: string; p_segments: Json }
        Returns: {
          brief_id: string
          company_id: string
          created_at: string
          id: string
          kind: string
          layout: string
          overlay_style: NonNullable<Json>
          overlay_text: string | null
          screenshot_url: string | null
          screenshot_width: number | null
          screenshot_x: number | null
          screenshot_y: number | null
          show_on_screen: boolean
          slot_index: number
          talking_point_index: number | null
          text_y: number | null
        }[]
        SetofOptions: {
          from: "*"
          to: "brief_segments"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      terms_lines: { Args: { p_new: Json; p_old: Json }; Returns: Json }
      terms_preview: {
        Args: { p_floors: boolean; p_listing_id: string; p_patch: Json }
        Returns: Json
      }
      type_rate: { Args: { p_key: string; p_rates: Json }; Returns: number }
      unique_company_slug: { Args: { p_name: string }; Returns: string }
      unpaid_pay_terms: { Args: Record<PropertyKey, never>; Returns: Json }
      unread_inbox_count: { Args: Record<PropertyKey, never>; Returns: number }
      unread_inbox_count_for: {
        Args: { p_company_id: string }
        Returns: number
      }
      update_contract: {
        Args: {
          p_creator: string
          p_listing: Omit<
            Database["public"]["Tables"]["marketplace_listings"]["Row"],
            Database["public"]["Tables"]["marketplace_listings"]["ComputedFields"]
          >
          p_prior: string
          p_starts: string
        }
        Returns: string
      }
      view_flags_feed: {
        Args: { p_company: string; p_open_only?: boolean }
        Returns: {
          assignment_id: string
          created_at: string
          creator_id: string
          creator_name: string
          engaged: number
          gained: number
          id: string
          likes: number
          platform: string
          post_id: string
          post_title: string
          post_url: string
          reason: string
          resolved_at: string
          status: string
          usual_views: number
          views: number
          window_hours: number
        }[]
      }
      wallet_ledger_balance: {
        Args: { p_company: string; p_creator: string }
        Returns: number
      }
      wallet_move: {
        Args: { p_available: number; p_pending: number; p_wallet: string }
        Returns: {
          available_cents: number
          company_id: string
          creator_id: string
          id: string
          mercury_invite_id: string | null
          mercury_invite_reminder_sent_at: string | null
          mercury_invite_sent_at: string | null
          mercury_invite_status: string
          mercury_onboarded_at: string | null
          mercury_onboarding_url: string | null
          mercury_recipient_id: string | null
          mercury_w9_status: string
          payout_rail: string
          payout_ready: boolean
          pending_cents: number
          stripe_connect_account_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "creator_wallets"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      withdraw_marketplace_application: {
        Args: { p_id: string }
        Returns: {
          apply_signature_svg: string | null
          apply_signed_at: string | null
          apply_signed_ip: string | null
          apply_signed_name: string | null
          apply_signed_user_agent: string | null
          company_id: string
          contract_body: string | null
          contract_sha256: string | null
          contract_title: string | null
          contract_version: number | null
          created_at: string
          creator_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          invite_message: string | null
          invited_by: string | null
          listing_id: string
          note: string | null
          origin: string
          pay_terms: Json | null
          signature_svg: string | null
          signed_at: string | null
          signed_ip: string | null
          signed_name: string | null
          signed_user_agent: string | null
          start_date: string | null
          status: string
          terms_from: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
