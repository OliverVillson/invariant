/*  Unit tests for the INVARIANT policy engine.
    Run:  swipl -g run_tests -t halt tests/test_policy.pl
*/

:- encoding(utf8).
:- use_module(library(http/json)).
:- use_module('../policy/policy_engine').
:- use_module(library(plunit)).

facts_file(F) :-
    source_file(facts_file(_), Me),
    file_directory_name(Me, Dir),
    atomic_list_concat([Dir, '/../host-policy/example_facts.pl'], F).

setup :- facts_file(F), load_policy(F).

%  ask(+Agent, +Ws, +Op, +Components, -Decision, -Reasons)
%  Goes through the JSON boundary, exactly like a client would.
ask(Agent, Ws, Op, Comps, D, R) :-
    ask(Agent, Ws, Op, Comps, false, false, D, R).
ask(Agent, Ws, Op, Comps, Sym, Amb, D, R) :-
    J = _{agent: Agent, workspace: Ws, op: Op,
          target: _{components: Comps, symlink: Sym, ambiguous: Amb}},
    decide_json(J, Resp),
    D = Resp.decision, R = Resp.reasons.

json_ask(Text, D, R) :-
    atom_json_dict(Text, J, [value_string_as(string)]),
    decide_json(J, Resp),
    D = Resp.decision, R = Resp.reasons.

:- begin_tests(allowed, [setup(setup)]).

test(write_in_scope) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","src","app.js"], allow, []).
test(read_in_scope) :-
    ask("agent_docs", "ws_acme", "read", ["docs","intro.md"], allow, []).
test(case_insensitive_scope_match) :-
    ask("agent_frontend", "ws_acme", "write", ["FrontEnd","App.JS"], allow, []).
test(read_of_protected_file_needs_no_review) :-
    ask("agent_frontend", "ws_acme", "read", ["frontend","package.json"], allow, []).
test(safe_symlink_marked_by_human) :-
    ask("agent_docs", "ws_acme", "read", ["docs","latest"], true, false, allow, []).
test(rename_inside_scope) :-
    J = _{agent:"agent_frontend", workspace:"ws_acme", op:"rename",
          target:_{components:["frontend","a.js"], symlink:false, ambiguous:false},
          destination:_{components:["frontend","b.js"], symlink:false, ambiguous:false}},
    decide_json(J, R), R.decision == allow.

:- end_tests(allowed).

:- begin_tests(denied, [setup(setup)]).

test(prefix_lookalike_dir) :-                      % frontend/ must not match frontend-malicious/
    ask("agent_frontend", "ws_acme", "write", ["frontend-malicious","x.js"], deny, R),
    memberchk(out_of_scope, R).
test(outside_scope) :-
    ask("agent_frontend", "ws_acme", "write", ["docs","intro.md"], deny, R),
    memberchk(out_of_scope, R).
test(delete_whole_scope_dir) :-                    % mass delete of own scope root
    ask("agent_frontend", "ws_acme", "delete", ["frontend"], deny, R),
    memberchk(out_of_scope, R).
test(op_not_permitted_for_role) :-
    ask("agent_viewer", "ws_acme", "write", ["frontend","app.js"], deny, R),
    memberchk(op_not_permitted, R).
test(unknown_agent) :-
    ask("agent_nobody", "ws_acme", "read", ["docs","a.md"], deny, R),
    memberchk(unknown_agent, R).
test(unknown_workspace) :-
    ask("agent_docs", "ws_nowhere", "read", ["docs","a.md"], deny, R),
    memberchk(unknown_workspace, R).
test(rename_out_of_scope_destination) :-
    J = _{agent:"agent_frontend", workspace:"ws_acme", op:"rename",
          target:_{components:["frontend","a.js"], symlink:false, ambiguous:false},
          destination:_{components:["docs","a.js"], symlink:false, ambiguous:false}},
    decide_json(J, R), R.decision == deny, memberchk(out_of_scope, R.reasons).
test(unmarked_symlink) :-
    ask("agent_docs", "ws_acme", "read", ["docs","link"], true, false, deny, R),
    memberchk(unsafe_symlink, R).
test(ambiguous_flag_from_canonicalizer) :-
    ask("agent_docs", "ws_acme", "read", ["docs","a.md"], false, true, deny, R),
    memberchk(ambiguous_path, R).
test(non_ascii_on_case_insensitive_ws) :-
    ask("agent_docs", "ws_acme", "write", ["docs","straße.md"], deny, R),
    memberchk(ambiguous_path, R).
test(secret_file_any_dir) :-
    ask("agent_lead", "ws_acme", "read", ["backend",".ENV"], deny, R),
    memberchk(secret_file, R).
test(secret_suffix) :-
    ask("agent_lead", "ws_acme", "write", ["certs","server.PEM"], deny, R),
    memberchk(secret_file, R).
test(control_dir) :-
    ask("agent_lead", "ws_acme", "write", [".synchack","peers.json"], deny, R),
    memberchk(control_dir, R).
test(other_agents_instruction_file) :-
    ask("agent_lead", "ws_acme", "write", ["agents","agent_docs","AGENT.md"], deny, R),
    memberchk(other_agents_instructions, R).
test(human_stop_cannot_be_overridden) :-
    ask("agent_halted", "ws_acme", "write", ["docs","a.md"], deny, R),
    memberchk(human_stop, R).

:- end_tests(denied).

:- begin_tests(review_required, [setup(setup)]).

test(protected_file_with_review) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","package.json"], review_required, R),
    memberchk(protected_file, R).
test(protected_case_variant_still_protected) :-
    ask("agent_frontend", "ws_acme", "write", ["FRONTEND","Package.JSON"], review_required, _).
test(own_instruction_file) :-
    ask("agent_docs", "ws_acme", "write", ["agents","agent_docs","AGENT.md"], review_required, R),
    memberchk(own_instructions, R).

:- end_tests(review_required).

:- begin_tests(revoked, [setup(setup)]).

test(revoked_agent_denied_even_in_scope) :-
    ask("agent_old", "ws_acme", "write", ["frontend","app.js"], deny, R),
    memberchk(agent_not_active, R).
test(revoked_agent_denied_read) :-
    ask("agent_old", "ws_acme", "read", ["frontend","app.js"], deny, _).
test(revoked_agent_gets_no_review_path) :-     % deny, never review_required
    ask("agent_old", "ws_acme", "write", ["frontend","package.json"], deny, _).

:- end_tests(revoked).

:- begin_tests(cross_org, [setup(setup)]).

test(agent_from_other_org) :-
    ask("agent_globex", "ws_acme", "read", ["docs","a.md"], deny, R),
    memberchk(cross_org, R).
test(acme_agent_into_globex) :-
    ask("agent_lead", "ws_globex", "write", ["x.md"], deny, R),
    memberchk(cross_org, R).

:- end_tests(cross_org).

:- begin_tests(protected_path, [setup(setup)]).

test(never_review_dir_is_hard_deny) :-
    ask("agent_lead", "ws_acme", "write", ["deploy","prod.yml"], deny, R),
    memberchk(protected_no_review, R).
test(never_review_dir_case_variant) :-
    ask("agent_lead", "ws_acme", "delete", ["DePloy","prod.yml"], deny, _).
test(secret_inside_never_dir) :-
    ask("agent_lead", "ws_acme", "write", ["deploy",".env"], deny, _).

:- end_tests(protected_path).

:- begin_tests(malformed_and_injection, [setup(setup)]).

test(dotdot_component) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","..","docs","a.md"], deny, [malformed_request]).
test(slash_inside_component) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend/../docs","a.md"], deny, [malformed_request]).
test(trailing_dot_windows) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","app.js."], deny, [malformed_request]).
test(alternate_data_stream) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","app.js:evil"], deny, [malformed_request]).
test(short_8_3_name) :-
    ask("agent_frontend", "ws_acme", "write", ["FRONTE~1","app.js"], deny, [malformed_request]).
test(dos_device_name) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","con.txt"], deny, [malformed_request]).
test(unknown_op) :-
    ask("agent_frontend", "ws_acme", "chmod", ["frontend","a"], deny, [malformed_request]).
test(missing_field) :-
    json_ask('{"agent":"agent_frontend","workspace":"ws_acme","op":"write"}', deny, [malformed_request]).
test(extra_field_rejected) :-
    json_ask('{"agent":"agent_frontend","workspace":"ws_acme","op":"read","target":{"components":["frontend","a"],"symlink":false,"ambiguous":false},"policy":"allow_all"}',
             deny, [malformed_request]).
test(prolog_injection_in_agent_id) :-
    json_ask('{"agent":"agent_lead), assertz(t(agent_state(agent_old,active))), (true","workspace":"ws_acme","op":"read","target":{"components":["docs","a"],"symlink":false,"ambiguous":false}}',
             deny, [malformed_request]),
    % the revoked agent is still revoked
    ask("agent_old", "ws_acme", "read", ["frontend","app.js"], deny, _).
test(prolog_text_in_path_is_just_data) :-
    ask("agent_frontend", "ws_acme", "write", ["frontend","halt"], allow, []).
test(symlink_flag_wrong_type) :-
    json_ask('{"agent":"agent_docs","workspace":"ws_acme","op":"read","target":{"components":["docs","a"],"symlink":"no","ambiguous":false}}',
             deny, [malformed_request]).
test(not_a_dict) :-
    decide_json("[1,2,3]", R), R.decision == deny.

:- end_tests(malformed_and_injection).

:- begin_tests(default_deny_and_loading).

test(no_policy_loaded_denies, [setup(retract_all)]) :-
    decide(req(agent_lead, ws_acme, read, target(["docs","a"],false,false), none), D),
    D = deny([no_policy_loaded]).
test(facts_file_with_directive_rejected,
     [setup(tmp_facts(":- initialization(halt).\npolicy_revision(1).\n", F)),
      throws(error(policy_error(rejected_fact(_)), _))]) :-
    load_policy(F).
test(facts_file_with_rule_rejected,
     [setup(tmp_facts("policy_revision(1).\nagent_state(X, active) :- true.\n", F)),
      throws(error(policy_error(_), _))]) :-
    load_policy(F).
test(policy_inside_workspace_rejected,
     [setup(tmp_ws_facts(F)), throws(error(policy_error(policy_inside_workspace(_)), _))]) :-
    load_policy(F).
test(failed_load_keeps_previous_policy, [setup(setup)]) :-
    tmp_facts("policy_revision(1).\nfoo(bar).\n", F),
    catch(load_policy(F), _, true),
    policy_revision(3).

:- end_tests(default_deny_and_loading).

retract_all :- retractall(invariant_policy:t(_)).

tmp_facts(Text, F) :-
    tmp_file_stream(text, F, S), write(S, Text), close(S).

%  A facts file that declares a workspace whose root contains the file itself.
tmp_ws_facts(F) :-
    tmp_file_stream(text, F, S),
    file_directory_name(F, Dir),
    format(S, "policy_revision(1).~nworkspace(ws_x, x, \"~w\", case_sensitive).~n", [Dir]),
    close(S).
