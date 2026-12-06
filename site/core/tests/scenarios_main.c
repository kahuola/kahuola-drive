/* Runs the rule and boundary suites of target/tests unchanged (test_risk, test_boundary, test_rules2..5), with their own
 * checks. Usage: scenarios <path to target/tests> > trace. Check totals go to stderr. */
#include <stdio.h>
#include <unistd.h>
int t_fails = 0, t_checks = 0;
void test_risk(void); void test_boundary(void); void test_rules2(void); void test_rules3(void); void test_rules4(void); void test_rules5(void);
int main(int argc, char **argv) {
    if (argc < 2 || chdir(argv[1]) != 0) { fprintf(stderr, "usage: scenarios <target/tests>\n"); return 2; }
    test_risk(); test_boundary(); test_rules2(); test_rules3(); test_rules4(); test_rules5();
    fprintf(stderr, "%d checks, %d failures\n", t_checks, t_fails);
    return t_fails ? 1 : 0;
}
