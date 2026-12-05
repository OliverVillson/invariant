% JSON-lines worker: one JSON object per line on stdin, one per line on stdout.
% Request text is only ever read as JSON data (json_read_dict), never as Prolog terms or code.
%   INVARIANT_POLICY_FACTS=prolog/facts/demo.pl swipl prolog/worker.pl
%   {"cmd":"decide","org":"demo-org","workspace":"demo-repo","member":"alice","operation":"modify","path_key":"frontend/app.ts"}
%   {"cmd":"scopes"}

:- use_module(library(json)).
:- use_module(policy).
:- initialization(main, main).

main :-
    getenv('INVARIANT_POLICY_FACTS', FactsFile),
    facts:consult(FactsFile),
    loop.

loop :-
    catch(json_read_dict(user_input, In, [end_of_file(eof)]), _, In = bad),
    (   In == eof
    ->  true
    ;   reply(In, Out),
        json_write_dict(user_output, Out, [width(0)]),
        nl(user_output),
        flush_output(user_output),
        loop
    ).

reply(In, Out) :-
    (   catch(answer(In, O), _, fail)
    ->  Out = O
    ;   Out = _{error: "bad request or engine error"}
    ).

answer(In, _{verdict: V, rule: R}) :-
    get_dict(cmd, In, "decide"),
    field(In, org, Org), field(In, workspace, Ws), field(In, member, M),
    field(In, operation, Op), get_dict(path_key, In, PK), string(PK),
    split_string(PK, "/", "", Parts),
    maplist([P, A]>>atom_string(A, P), Parts, Segs),
    decide(req(Org, Ws, M, Op, Segs), V, R).
answer(In, _{scopes: Pairs}) :-
    get_dict(cmd, In, "scopes"),
    scope_list(L),
    findall(_{member: M, scope: S}, member(M-S, L), Pairs).

field(D, K, A) :- get_dict(K, D, S), string(S), atom_string(A, S).
