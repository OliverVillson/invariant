/*  INVARIANT policy engine (task B1)
    ==================================

    Decides whether one proposed agent action on the SyncHack shared folder
    may run. Answers are always one of:

        allow
        deny(Reasons)
        review_required(Reasons)

    Design rules (from B1):
      * Trusted facts are loaded only from a host-controlled file that lives
        OUTSIDE every synchronized workspace root (checked at load time).
      * The facts file is read as data, term by term. Only a fixed set of
        fact shapes is accepted; directives, clauses with bodies, variables
        and unknown predicates make the load fail. Nothing in it is executed.
      * Client requests arrive as JSON and are converted into a structured
        request term by a strict validator. No client text is ever turned
        into Prolog source or a goal. The only entry point is decide/2;
        there is no way to run an arbitrary query.
      * Default deny: malformed input, missing facts, unknown values, engine
        exceptions, timeouts and any rule that cannot be proven all give
        deny/1.
      * Paths are lists of components produced by the canonicalizer (Sven).
        Scope is matched per component, so frontend/ never matches
        frontend-malicious/. Case-insensitive workspaces compare lowercased
        ASCII components; anything that could be ambiguous is rejected.

    Decision order:
      1. Validate the request          -> deny(malformed_request ...)
      2. Base requirements (all must hold): active member, same org as the
         workspace, workspace membership, role permits op, path in scope
                                       -> deny(...)
      3. Hard denies (cannot be overridden, not even by human review)
                                       -> deny(...)
      4. Protected file whose policy allows review
                                       -> review_required(...)
      5. Otherwise                     -> allow
*/

:- module(invariant_policy,
          [ load_policy/1,          % +FactsFile
            decide/2,               % +Request, -Decision
            decide_json/2,          % +JsonDict, -ResponseDict
            serve/0,                % JSON-lines loop on stdin/stdout
            policy_revision/1,      % -Rev
            main/0                  % swipl policy_engine.pl --facts FILE
          ]).

:- use_module(library(lists)).
:- use_module(library(apply)).
:- use_module(library(http/json)).

:- dynamic t/1.                     % t(Fact): the trusted fact store
:- dynamic loaded_file/1.

%!  limits
max_components(64).
max_component_length(255).
max_id_length(128).

known_op(read).
known_op(write).
known_op(create).
known_op(delete).
known_op(rename).

mutating_op(Op) :- Op \== read.

/* ------------------------------------------------------------------
   Trusted facts
   ------------------------------------------------------------------

   Accepted fact shapes (all must be ground):

     policy_revision(Int).
     org(Org).
     workspace(Ws, Org, RootPath, Case).       Case: case_sensitive | case_insensitive
                                               RootPath: absolute host path (string)
     member(Agent, Org).
     agent_state(Agent, State).                State: active | revoked
     workspace_member(Agent, Ws, Role).
     role_permits(Role, Op).
     scope(Agent, Ws, Components).             [] = whole workspace
     protected(Ws, Components, Review).        Review: review | never
     instruction_file(Ws, Components, Owner).  agent-instruction file owned by Owner
     control_dir(Ws, Components).              sync / policy control dirs (hard deny)
     secret_name(LowercaseName).               e.g. '.env' (hard deny, any dir)
     secret_suffix(LowercaseSuffix).           e.g. '.pem'
     human_stop(Ws, all).                      a human pressed stop for the whole workspace
     human_stop(Ws, Agent).                    ...or for one agent
     safe_symlink(Ws, Components).             symlink explicitly marked safe by a human

   Components are lists of strings, e.g. ["frontend","app.js"].
*/

fact_shape(policy_revision(R))          :- integer(R), R >= 0.
fact_shape(org(O))                      :- atom(O).
fact_shape(workspace(W,O,Root,C))       :- atom(W), atom(O), string(Root),
                                           memberchk(C, [case_sensitive, case_insensitive]).
fact_shape(member(A,O))                 :- atom(A), atom(O).
fact_shape(agent_state(A,S))            :- atom(A), memberchk(S, [active, revoked]).
fact_shape(workspace_member(A,W,R))     :- atom(A), atom(W), atom(R).
fact_shape(role_permits(R,Op))          :- atom(R), known_op(Op).
fact_shape(scope(A,W,P))                :- atom(A), atom(W), fact_path(P).
fact_shape(protected(W,P,Rv))           :- atom(W), fact_path(P), memberchk(Rv, [review, never]).
fact_shape(instruction_file(W,P,A))     :- atom(W), fact_path(P), atom(A).
fact_shape(control_dir(W,P))            :- atom(W), fact_path(P).
fact_shape(secret_name(N))              :- string(N).
fact_shape(secret_suffix(N))            :- string(N).
fact_shape(human_stop(W,X))             :- atom(W), atom(X).
fact_shape(safe_symlink(W,P))           :- atom(W), fact_path(P).

fact_path(P) :- is_list(P), maplist(valid_component, P).

%!  load_policy(+File) is det.
%   Replace the trusted store with the facts in File. Throws on any
%   problem; the previous store is kept if loading fails.

load_policy(File) :-
    absolute_file_name(File, Abs, [access(read)]),
    setup_call_cleanup(
        open(Abs, read, In, [encoding(utf8)]),
        read_facts(In, Facts),
        close(In)),
    check_required(Facts),
    check_outside_workspaces(Abs, Facts),
    transaction(( retractall(t(_)),
                  retractall(loaded_file(_)),
                  forall(member(F, Facts), assertz(t(F))),
                  assertz(loaded_file(Abs)) )).

read_facts(In, Facts) :-
    read_term(In, T, [syntax_errors(error), double_quotes(string)]),
    (   T == end_of_file
    ->  Facts = []
    ;   (   ground(T), \+ T = (_ :- _), \+ T = (:- _), fact_shape(T)
        ->  Facts = [T|Rest],
            read_facts(In, Rest)
        ;   throw(error(policy_error(rejected_fact(T)), _))
        )
    ).

check_required(Facts) :-
    findall(R, member(policy_revision(R), Facts), Rs),
    (   Rs = [_]
    ->  true
    ;   throw(error(policy_error(need_exactly_one_policy_revision), _))
    ).

%   B1: policies must live outside the synchronized workspace.
check_outside_workspaces(Abs, Facts) :-
    host_components(Abs, FileC),
    forall(member(workspace(W,_,Root,_), Facts),
           (   host_components(Root, RootC),
               (   append(RootC, _, FileC)
               ->  throw(error(policy_error(policy_inside_workspace(W)), _))
               ;   true
               ))).

host_components(Path, Cs) :-
    atom_string(Path, S0),
    string_lower(S0, S1),                          % conservative: treat host as case-insensitive
    split_string(S1, "/\\", "", Parts),
    exclude(==(""), Parts, Cs).

policy_revision(R) :- t(policy_revision(R)), !.
policy_revision(none).

/* ------------------------------------------------------------------
   Public entry points
   ------------------------------------------------------------------ */

%!  decide(+Request, -Decision) is det.
%   Request is req(Agent, Ws, Op, Target, Dest) built by the validator.
%   Never fails and never throws: any failure or exception becomes deny.

decide(Req, Decision) :-
    catch(( decide_(Req, D0) -> D = D0 ; D = deny([no_rule_matched]) ),
          _Error,
          D = deny([engine_error])),
    (   valid_decision(D) -> Decision = D ; Decision = deny([engine_error]) ).

valid_decision(allow).
valid_decision(deny(L))            :- is_list(L), L \== [].
valid_decision(review_required(L)) :- is_list(L), L \== [].

decide_(_, deny([no_policy_loaded])) :-
    \+ t(policy_revision(_)), !.
decide_(Req, Decision) :-
    Req = req(Agent, Ws, Op, Target, Dest),
    targets(Op, Target, Dest, Targets),
    findall(R, base_failure(Agent, Ws, Op, Targets, R), Base0),
    sort(Base0, Base),
    (   Base \== []
    ->  Decision = deny(Base)
    ;   findall(R, (member(T, Targets), hard_deny(Agent, Ws, Op, T, R)), Hard0),
        sort(Hard0, Hard),
        (   Hard \== []
        ->  Decision = deny(Hard)
        ;   findall(R, (member(T, Targets), needs_review(Op, Ws, T, R)), Rev0),
            sort(Rev0, Rev),
            (   Rev \== []
            ->  Decision = review_required(Rev)
            ;   Decision = allow
            )
        )
    ).

targets(rename, T, D, [T, D]) :- !, D \== none.
targets(_, T, none, [T]).

/* ------------------------------------------------------------------
   Base requirements: every one must be provable from trusted facts.
   Each clause names a failure reason; a missing fact is a failure.
   ------------------------------------------------------------------ */

base_failure(A, _, _, _, unknown_agent)        :- \+ t(member(A, _)).
base_failure(A, _, _, _, agent_not_active)     :- \+ t(agent_state(A, active)).
base_failure(_, W, _, _, unknown_workspace)    :- \+ t(workspace(W, _, _, _)).
base_failure(A, W, _, _, cross_org)            :- t(workspace(W, WOrg, _, _)),
                                                  \+ t(member(A, WOrg)).
base_failure(A, W, _, _, not_workspace_member) :- \+ t(workspace_member(A, W, _)).
base_failure(A, W, Op, _, op_not_permitted)    :- \+ ( t(workspace_member(A, W, Role)),
                                                       t(role_permits(Role, Op)) ).
base_failure(A, W, Op, Ts, out_of_scope)       :- member(T, Ts),
                                                  \+ in_scope(A, W, Op, T).
base_failure(_, W, _, Ts, ambiguous_path)      :- member(T, Ts),
                                                  ambiguous_target(W, T).
base_failure(_, W, _, Ts, unsafe_symlink)      :- member(T, Ts),
                                                  T = target(P, true, _),
                                                  \+ ( t(safe_symlink(W, SP)),
                                                       same_path(W, SP, P) ).

%   Component-wise scope check. Mutating ops must target something strictly
%   inside the scope (so an agent cannot delete or rename its whole scope).
in_scope(A, W, Op, target(P, _, _)) :-
    t(scope(A, W, S)),
    norm_path(W, S, NS),
    norm_path(W, P, NP),
    append(NS, Rest, NP),
    (   mutating_op(Op) -> Rest \== [] ; true ).

ambiguous_target(_, target(_, _, true)).                 % canonicalizer said so
ambiguous_target(W, target(P, _, _)) :-
    t(workspace(W, _, _, case_insensitive)),
    member(C, P),
    \+ ascii_string(C).                                  % non-ASCII case folding is ambiguous

/* ------------------------------------------------------------------
   Hard denies: no override, no review.
   ------------------------------------------------------------------ */

hard_deny(A, W, _, _, human_stop)              :- t(human_stop(W, all)) ; t(human_stop(W, A)).
hard_deny(_, W, _, target(P,_,_), control_dir) :- t(control_dir(W, CD)), path_within(W, CD, P).
hard_deny(_, _, _, target(P,_,_), secret_file) :- last(P, Name), secret_like(Name).
hard_deny(A, W, Op, target(P,_,_), other_agents_instructions) :-
    mutating_op(Op),
    t(instruction_file(W, IP, Owner)), Owner \== A,
    same_path(W, IP, P).
hard_deny(_, W, Op, target(P,_,_), protected_no_review) :-
    mutating_op(Op),
    t(protected(W, PP, never)), path_within(W, PP, P).

secret_like(Name) :-
    string_lower(Name, L),
    (   t(secret_name(L))
    ;   t(secret_suffix(Suf)), string_concat(_, Suf, L)
    ),
    !.

/* ------------------------------------------------------------------
   Review: protected files that policy allows a human to approve.
   Agents editing their OWN instruction file also need review.
   ------------------------------------------------------------------ */

needs_review(Op, W, target(P,_,_), protected_file) :-
    mutating_op(Op),
    t(protected(W, PP, review)), path_within(W, PP, P).
needs_review(Op, W, target(P,_,_), own_instructions) :-
    mutating_op(Op),
    t(instruction_file(W, IP, _)), same_path(W, IP, P).

/* ------------------------------------------------------------------
   Paths
   ------------------------------------------------------------------ */

norm_path(W, P, N) :-
    (   t(workspace(W, _, _, case_insensitive))
    ->  maplist(string_lower, P, N)
    ;   N = P
    ).

same_path(W, A, B) :- norm_path(W, A, N), norm_path(W, B, N).

path_within(W, Prefix, P) :-          % Prefix is P or an ancestor dir of P
    norm_path(W, Prefix, NPre),
    norm_path(W, P, NP),
    append(NPre, _, NP).

%   A component is rejected if it could mean different things on different
%   OSes or filesystems. The canonicalizer should already prevent these;
%   this is defence in depth.
valid_component(C) :-
    string(C),
    string_length(C, Len), Len > 0,
    max_component_length(Max), Len =< Max,
    C \== ".", C \== "..",
    string_codes(C, Codes),
    \+ ( member(X, Codes), bad_code(X) ),
    \+ sub_string(C, _, 1, 0, "."),                % trailing dot (Windows strips it)
    \+ sub_string(C, _, 1, 0, " "),                % trailing space (Windows strips it)
    \+ sub_string(C, 0, 1, _, " "),
    \+ short_name(C),
    \+ dos_device(C).

bad_code(X) :- X < 32.
bad_code(127).
bad_code(X) :- memberchk(X, `/\\:*?"<>|`).

short_name(C) :-                                  % Windows 8.3 alias like PROGRA~1
    sub_string(C, B, 1, _, "~"),
    B1 is B + 1,
    sub_string(C, B1, 1, _, D),
    string_codes(D, [Code]), code_type(Code, digit), !.

dos_device(C) :-
    string_lower(C, L),
    split_string(L, ".", "", [Base|_]),
    (   memberchk(Base, ["con","prn","aux","nul"])
    ;   string_length(Base, 4),
        (sub_string(Base, 0, 3, _, "com") ; sub_string(Base, 0, 3, _, "lpt")),
        sub_string(Base, 3, 1, 0, N), memberchk(N, ["1","2","3","4","5","6","7","8","9"])
    ), !.

ascii_string(S) :- string_codes(S, Cs), forall(member(C, Cs), C < 128).

/* ------------------------------------------------------------------
   JSON boundary (the only client-facing interface)
   ------------------------------------------------------------------

   Request:
     {"agent": "agent_frontend",
      "workspace": "ws_acme",
      "op": "write",
      "target": {"components": ["frontend","app.js"],
                 "symlink": false, "ambiguous": false},
      "destination": { same shape, only for "rename" }}

   Response:
     {"decision": "allow" | "deny" | "review_required",
      "reasons": [...], "policy_revision": N}
*/

decide_json(Json, Response) :-
    catch(( request_from_json(Json, Req) -> true ; Req = invalid ),
          _, Req = invalid),
    (   Req == invalid
    ->  Decision = deny([malformed_request])
    ;   decide(Req, Decision)
    ),
    decision_response(Decision, Response).

request_from_json(J, req(Agent, Ws, Op, Target, Dest)) :-
    is_dict(J),
    dict_keys(J, Keys),
    subset(Keys, [agent, workspace, op, target, destination]),
    get_dict(agent, J, AS),     id_atom(AS, Agent),
    get_dict(workspace, J, WS), id_atom(WS, Ws),
    get_dict(op, J, OS),        string(OS), atom_string(Op, OS), known_op(Op),
    get_dict(target, J, TJ),    target_from_json(TJ, Target),
    (   Op == rename
    ->  get_dict(destination, J, DJ), target_from_json(DJ, Dest)
    ;   \+ get_dict(destination, J, _), Dest = none
    ).

target_from_json(J, target(P, Sym, Amb)) :-
    is_dict(J),
    dict_keys(J, Keys),
    msort(Keys, [ambiguous, components, symlink]),   % all three required, nothing else
    get_dict(components, J, P),
    is_list(P), P \== [],
    length(P, N), max_components(Max), N =< Max,
    maplist(valid_component, P),
    get_dict(symlink, J, Sym),   memberchk(Sym, [true, false]),
    get_dict(ambiguous, J, Amb), memberchk(Amb, [true, false]).

dict_keys(D, Keys) :- dict_pairs(D, _, Pairs), pairs_keys(Pairs, Keys).

id_atom(S, A) :-
    string(S),
    string_length(S, L), L > 0, max_id_length(Max), L =< Max,
    string_codes(S, Cs),
    forall(member(C, Cs), id_code(C)),
    atom_string(A, S).

id_code(C) :- code_type(C, alnum), C < 128, !.
id_code(0'_).
id_code(0'-).
id_code(0'.).

decision_response(D, _{decision: Name, reasons: Reasons, policy_revision: Rev}) :-
    policy_revision(Rev),
    (   D == allow                -> Name = allow, Reasons = []
    ;   D = deny(Reasons)         -> Name = deny
    ;   D = review_required(Reasons) -> Name = review_required
    ).

%!  serve
%   One JSON request per line on stdin, one JSON response per line on stdout.
%   Anything that is not a valid request gets a deny response.

serve :-
    set_stream(user_input, encoding(utf8)),
    set_stream(user_output, encoding(utf8)),
    serve_loop.

serve_loop :-
    read_line_to_string(user_input, Line),
    (   Line == end_of_file
    ->  true
    ;   catch(( atom_json_dict(Line, J, [value_string_as(string), tag('')]),
                decide_json(J, Resp) ),
              _, decision_response(deny([malformed_request]), Resp)),
        json_write_dict(user_output, Resp, [width(0)]),
        nl(user_output),
        flush_output(user_output),
        serve_loop
    ).

%!  main
%   Command line:  swipl -q -g invariant_policy:main -t halt policy_engine.pl -- --facts FILE
%   Loads the trusted facts, then serves JSON lines. If the facts cannot be
%   loaded it still serves, and every answer is deny([no_policy_loaded]).

main :-
    current_prolog_flag(argv, Argv),
    (   append(_, ['--facts', File|_], Argv)
    ->  catch(load_policy(File), E,
              ( print_message(error, E),
                format(user_error, "invariant_policy: facts not loaded, denying everything~n", []) ))
    ;   format(user_error, "invariant_policy: no --facts given, denying everything~n", [])
    ),
    serve.
