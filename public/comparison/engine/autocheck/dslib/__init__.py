"""datasheet -> Rule, phase 1 (ds2rule design v0.2): Excel master <-> JSON, validator, row signatures, compiler.

Excel is the master; AI output is JSON; both convert losslessly. Only signed + applicable rows are compiled into
config/ds_compiled.yaml, the one file the engine reads. No file / an empty library = today's behaviour.
"""
