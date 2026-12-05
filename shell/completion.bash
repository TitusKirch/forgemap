_forgemap_complete() {
    local -a words=()
    local line=${COMP_LINE:0:COMP_POINT} part previous= prefix= candidate
    local i index=-1
    for ((i=0; i<=COMP_CWORD; i++)); do
        part=${COMP_WORDS[i]}
        if ((i == COMP_CWORD)) && [[ $part != +([:=]) ]]; then
            part=$2
        fi

        # Bash splits --option=value and forge:slug at Readline word breaks.
        # Only join adjacent pieces; a separate argument may start with a break.
        if ((i > 0)) && [[ $line == "$part"* && ( $part == +([:=]) || $previous == +([:=]) ) ]]; then
            words[index]+=$part
        else
            index=$((index + 1))
            words[index]=$part
            prefix=
        fi
        if [[ $part == +([:=]) ]]; then
            prefix=${words[index]}
        fi
        line=${line#*"$part"}
        previous=$part
    done

    COMPREPLY=()
    while IFS= read -r candidate || [[ -n $candidate ]]; do
        # Readline replaces the fragment after the last break.
        COMPREPLY+=("${candidate#"$prefix"}")
    done < <(FORGEMAP_COMPLETE=bash _CLAP_IFS=$'\n' _CLAP_COMPLETE_INDEX=$index \
        command forgemap -- "${words[@]}")
    if [[ ${COMPREPLY[0]-} == *[=/:] ]]; then
        compopt -o nospace 2>/dev/null || :
    fi
}
complete -o bashdefault -F _forgemap_complete FORGEMAP_WRAPPER
