package pizza.counter;

import org.openjdk.jcstress.annotations.Actor;
import org.openjdk.jcstress.annotations.Description;
import org.openjdk.jcstress.annotations.Expect;
import org.openjdk.jcstress.annotations.JCStressTest;
import org.openjdk.jcstress.annotations.Outcome;
import org.openjdk.jcstress.annotations.State;
import org.openjdk.jcstress.infra.results.II_Result;

import pizza.counter.db.DbVoteCounter;

@JCStressTest
@Description("DbVoteCounter behavior under concurrent load")
@Outcome(id = "1, 2", expect = Expect.ACCEPTABLE, desc = "Correct ordering")
@Outcome(id = "2, 1", expect = Expect.ACCEPTABLE, desc = "Correct ordering")
@Outcome(expect = Expect.FORBIDDEN, desc = "Lost update")
@State
public class DbVoteCounterStressTest {

    private final DbVoteCounter counter = new DbVoteCounter();

    @Actor
    public void actor1(II_Result r) {
        r.r1 = counter.vote("pizza1");
    }

    @Actor
    public void actor2(II_Result r) {
        r.r2 = counter.vote("pizza1");
    }
}
